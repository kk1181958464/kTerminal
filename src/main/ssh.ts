import { Client, type ClientChannel, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import { randomUUID } from 'crypto'
import { readFileSync } from 'fs'
import { StringDecoder } from 'string_decoder'
import type { WebContents } from 'electron'
import type { ConnectResult, HostKeyPrompt } from '../shared/types'
import { getSecret, getSession } from './store'
import { checkHostKey, trustHostKey } from './knownHosts'
import { dropTerminalOutput, flushTerminalOutput, pushTerminalOutput } from './outputBatcher'
import { cancelTabTransfers } from './transfer'

interface Connection {
  client: Client
  stream?: ClientChannel
  sftp?: Promise<SFTPWrapper>
  disposed?: boolean
  /** Settles a still-pending connect immediately (used when the user cancels). */
  cancel?: () => void
  /** Cleans up any pending host-key verification prompt for this connection. */
  verifyId?: string
}

type SshError = Error & { code?: string; level?: string }

const connections = new Map<string, Connection>()
const pendingVerifications = new Map<string, (accepted: boolean) => void>()

function send(wc: WebContents, channel: string, ...args: unknown[]): void {
  if (!wc.isDestroyed()) wc.send(channel, ...args)
}

export function replyVerifyHost(id: string, accepted: boolean): void {
  const resolve = pendingVerifications.get(id)
  if (!resolve) return
  pendingVerifications.delete(id)
  resolve(accepted)
}

function describeError(err: SshError): { error: string; needAuth?: boolean } {
  const msg = err.message || String(err)
  if (err.level === 'client-authentication')
    return { error: '认证失败，请检查用户名、密码或私钥', needAuth: true }
  if (/passphrase/i.test(msg)) return { error: '私钥已加密，请输入密码短语', needAuth: true }
  if (err.code === 'ECONNREFUSED') return { error: '连接被拒绝，请检查主机和端口' }
  if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') return { error: '无法解析主机名' }
  if (err.code === 'ETIMEDOUT' || /timed out/i.test(msg)) return { error: '连接超时' }
  if (err.code === 'EHOSTUNREACH' || err.code === 'ENETUNREACH') return { error: '主机不可达' }
  if (err.code === 'ECONNRESET') return { error: '连接被重置' }
  if (err.code === 'ENOENT') return { error: '找不到私钥文件' }
  return { error: msg }
}

export function connectShell(
  wc: WebContents,
  tabId: string,
  sessionId: string,
  cols: number,
  rows: number,
  secretOverride?: string
): Promise<ConnectResult> {
  closeShell(tabId)
  const session = getSession(sessionId)
  if (!session) return Promise.resolve({ ok: false, error: '会话不存在或已被删除' })

  const secret = secretOverride ?? getSecret(sessionId)
  const config: ConnectConfig = {
    host: session.host,
    port: session.port,
    username: session.username,
    readyTimeout: 30000,
    keepaliveInterval: 30000,
    tryKeyboard: true
  }
  try {
    if (session.authType === 'key') {
      config.privateKey = readFileSync(session.privateKeyPath ?? '')
      if (secret) config.passphrase = secret
    } else {
      config.password = secret
    }
  } catch (err) {
    return Promise.resolve({ ok: false, ...describeError(err as SshError) })
  }

  return new Promise((resolve) => {
    const client = new Client()
    const conn: Connection = { client }
    connections.set(tabId, conn)
    let settled = false
    let hostRejected = false
    let lastError: string | undefined

    const clearPendingVerify = (): void => {
      if (!conn.verifyId) return
      pendingVerifications.delete(conn.verifyId)
      conn.verifyId = undefined
    }

    const fail = (err: SshError): void => {
      if (settled) return
      settled = true
      clearPendingVerify()
      if (connections.get(tabId) === conn) connections.delete(tabId)
      client.end()
      resolve(hostRejected ? { ok: false, error: '已拒绝信任该主机密钥' } : { ok: false, ...describeError(err) })
    }
    conn.cancel = () => fail(new Error('已取消'))

    config.hostVerifier = (key: Buffer, verify: (valid: boolean) => void) => {
      const check = checkHostKey(session.host, session.port, key)
      if (check.status === 'trusted') return verify(true)
      if (conn.disposed || wc.isDestroyed()) return verify(false)
      const id = randomUUID()
      conn.verifyId = id
      pendingVerifications.set(id, (accepted) => {
        conn.verifyId = undefined
        if (conn.disposed || settled) return verify(false)
        if (accepted) {
          trustHostKey(session.host, session.port, check.keyType, check.fingerprint)
          verify(true)
        } else {
          hostRejected = true
          verify(false)
        }
      })
      const prompt: HostKeyPrompt = {
        id,
        tabId,
        host: session.host,
        port: session.port,
        keyType: check.keyType,
        fingerprint: check.fingerprint,
        previousFingerprint: check.status === 'changed' ? check.previousFingerprint : undefined
      }
      send(wc, 'ssh:verifyHost', prompt)
    }

    client.on('ready', () => {
      client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
        if (err) return fail(err)
        settled = true
        conn.stream = stream
        const decoder = new StringDecoder('utf8')
        const forward = (chunk: Buffer): void => pushTerminalOutput(wc, tabId, decoder.write(chunk))
        stream.on('data', forward)
        stream.stderr.on('data', forward)
        stream.on('close', () => client.end())
        resolve({ ok: true })
      })
    })
    client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) =>
      finish(prompts.map(() => secret ?? ''))
    )
    client.on('error', (err) => {
      if (!settled) fail(err)
      else lastError = describeError(err).error
    })
    client.on('close', () => {
      clearPendingVerify()
      if (connections.get(tabId) === conn) connections.delete(tabId)
      if (!settled) fail(new Error('连接已关闭'))
      else if (conn.stream && !conn.disposed) {
        flushTerminalOutput(tabId)
        cancelTabTransfers(tabId)
        send(wc, 'ssh:closed', tabId, lastError)
      }
    })
    // Disable Nagle: otherwise each keystroke typed while an earlier one is still unacknowledged
    // waits for that ACK, adding up to a full round trip of input lag on slow links.
    client.on('connect', () => client.setNoDelay(true))
    client.connect(config)
  })
}

export function getClient(tabId: string): Client {
  const conn = connections.get(tabId)
  if (!conn?.stream) throw new Error('会话未连接')
  return conn.client
}

export function openSftp(client: Client): Promise<SFTPWrapper> {
  return new Promise((resolve, reject) =>
    client.sftp((err, sftp) => (err ? reject(err) : resolve(sftp)))
  )
}

/** Shared SFTP channel used for browsing; transfers open their own channels. */
export function getSftp(tabId: string): Promise<SFTPWrapper> {
  const conn = connections.get(tabId)
  if (!conn?.stream) return Promise.reject(new Error('会话未连接'))
  conn.sftp ??= openSftp(conn.client).then(
    (sftp) => {
      sftp.on('close', () => (conn.sftp = undefined))
      return sftp
    },
    (err) => {
      conn.sftp = undefined
      throw err
    }
  )
  return conn.sftp
}

export function writeShell(tabId: string, data: string): void {
  connections.get(tabId)?.stream?.write(data)
}

export function resizeShell(tabId: string, cols: number, rows: number): void {
  connections.get(tabId)?.stream?.setWindow(rows, cols, 0, 0)
}

export function closeShell(tabId: string): void {
  const conn = connections.get(tabId)
  if (!conn) return
  conn.disposed = true
  connections.delete(tabId)
  dropTerminalOutput(tabId)
  cancelTabTransfers(tabId)
  conn.cancel?.()
  // end() waits for a pending TCP handshake to time out; destroy() drops the socket right away.
  if (!conn.stream) conn.client.destroy()
  else conn.client.end()
}

export function closeAllShells(): void {
  for (const id of [...connections.keys()]) closeShell(id)
}
