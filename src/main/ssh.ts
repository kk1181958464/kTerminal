import { Client, type ClientChannel, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import { randomUUID } from 'crypto'
import { readFileSync } from 'fs'
import { StringDecoder } from 'string_decoder'
import type { WebContents } from 'electron'
import type {
  AuthType,
  ConnectResult,
  HostKeyPrompt,
  PortForwardRule,
  QuickConnectTarget
} from '../shared/types'
import { getSecret, getSession, touchSession } from './store'
import { checkHostKey, trustHostKey } from './knownHosts'
import { dropTerminalOutput, flushTerminalOutput, pushTerminalOutput } from './outputBatcher'
import { cancelTabTransfers } from './transfer'
import { closeTabTunnels, startTunnel } from './tunnels'
import { clearMonitorCache } from './monitor'
import { stopRecording } from './logger'

interface Connection {
  client: Client
  /** Upstream ProxyJump clients that must be torn down with this connection. */
  jumps: Client[]
  stream?: ClientChannel
  sftp?: Promise<SFTPWrapper>
  disposed?: boolean
  /** Settles a still-pending connect immediately (used when the user cancels). */
  cancel?: () => void
  /** Cleans up any pending host-key verification prompt for this connection. */
  verifyId?: string
}

type SshError = Error & { code?: string; level?: string }

interface Endpoint {
  host: string
  port: number
  username: string
  authType: AuthType
  privateKeyPath?: string
  secret?: string
  jumpSessionId?: string
  portForwards?: PortForwardRule[]
}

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

function defaultAgentSocket(): string | undefined {
  if (process.platform === 'win32') return '\\\\.\\pipe\\openssh-ssh-agent'
  return process.env.SSH_AUTH_SOCK || undefined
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

function buildConfig(ep: Endpoint): ConnectConfig {
  const config: ConnectConfig = {
    host: ep.host,
    port: ep.port,
    username: ep.username,
    readyTimeout: 30000,
    keepaliveInterval: 30000,
    tryKeyboard: true
  }
  if (ep.authType === 'agent') {
    const agent = defaultAgentSocket()
    if (!agent) throw new Error('未检测到运行中的 SSH Agent（SSH_AUTH_SOCK 未设置）')
    config.agent = agent
  } else if (ep.authType === 'key') {
    config.privateKey = readFileSync(ep.privateKeyPath ?? '')
    if (ep.secret) config.passphrase = ep.secret
  } else {
    config.password = ep.secret
  }
  return config
}

function createHostVerifier(
  wc: WebContents,
  tabId: string,
  conn: Connection,
  host: string,
  port: number,
  onRejected: () => void
): NonNullable<ConnectConfig['hostVerifier']> {
  return (key: Buffer, verify: (valid: boolean) => void) => {
    const check = checkHostKey(host, port, key)
    if (check.status === 'trusted') return verify(true)
    if (conn.disposed || wc.isDestroyed()) return verify(false)
    const id = randomUUID()
    conn.verifyId = id
    pendingVerifications.set(id, (accepted) => {
      if (conn.verifyId === id) conn.verifyId = undefined
      if (conn.disposed) return verify(false)
      if (accepted) {
        trustHostKey(host, port, check.keyType, check.fingerprint)
        verify(true)
      } else {
        onRejected()
        verify(false)
      }
    })
    const prompt: HostKeyPrompt = {
      id,
      tabId,
      host,
      port,
      keyType: check.keyType,
      fingerprint: check.fingerprint,
      previousFingerprint: check.status === 'changed' ? check.previousFingerprint : undefined
    }
    send(wc, 'ssh:verifyHost', prompt)
  }
}

/** Recursively connects a ProxyJump chain and returns a forwarded stream to `targetHost:targetPort`. */
async function openJumpChannel(
  wc: WebContents,
  tabId: string,
  conn: Connection,
  jumpSessionId: string,
  targetHost: string,
  targetPort: number,
  visited: Set<string>,
  onRejected: () => void
): Promise<ClientChannel> {
  if (visited.has(jumpSessionId)) throw new Error('跳板机配置存在循环引用')
  visited.add(jumpSessionId)

  const jump = getSession(jumpSessionId)
  if (!jump) throw new Error('配置的跳板机会话不存在或已被删除')
  const secret = getSecret(jump.id)
  const cfg = buildConfig({ ...jump, secret })

  if (jump.jumpSessionId) {
    cfg.sock = await openJumpChannel(
      wc,
      tabId,
      conn,
      jump.jumpSessionId,
      jump.host,
      jump.port,
      visited,
      onRejected
    )
  }
  if (conn.disposed) throw new Error('已取消')

  cfg.hostVerifier = createHostVerifier(wc, tabId, conn, jump.host, jump.port, onRejected)

  const jumpClient = new Client()
  conn.jumps.push(jumpClient)

  await new Promise<void>((resolve, reject) => {
    let done = false
    const finish = (err?: Error): void => {
      if (done) return
      done = true
      if (err) reject(err)
      else resolve()
    }
    jumpClient.on('ready', () => finish())
    jumpClient.on('keyboard-interactive', (_n, _i, _l, prompts, reply) =>
      reply(prompts.map(() => secret ?? ''))
    )
    jumpClient.on('error', (err) => finish(err))
    jumpClient.on('close', () => finish(new Error(`跳板机 ${jump.name} 连接已关闭`)))
    jumpClient.on('connect', () => jumpClient.setNoDelay(true))
    jumpClient.connect(cfg)
  })

  if (conn.disposed) throw new Error('已取消')

  return new Promise<ClientChannel>((resolve, reject) => {
    jumpClient.forwardOut('127.0.0.1', 0, targetHost, targetPort, (err, stream) =>
      err ? reject(err) : resolve(stream)
    )
  })
}

async function connectEndpoint(
  wc: WebContents,
  tabId: string,
  ep: Endpoint,
  cols: number,
  rows: number,
  sessionId?: string
): Promise<ConnectResult> {
  closeShell(tabId)

  let config: ConnectConfig
  try {
    config = buildConfig(ep)
  } catch (err) {
    return { ok: false, ...describeError(err as SshError) }
  }

  const client = new Client()
  const conn: Connection = { client, jumps: [] }
  connections.set(tabId, conn)

  let settled = false
  let hostRejected = false
  let lastError: string | undefined

  const clearPendingVerify = (): void => {
    if (!conn.verifyId) return
    pendingVerifications.delete(conn.verifyId)
    conn.verifyId = undefined
  }

  const destroyJumps = (): void => {
    for (const j of conn.jumps) {
      try {
        j.destroy()
      } catch {
        // ignore
      }
    }
    conn.jumps = []
  }

  return new Promise((resolve) => {
    const fail = (err: SshError): void => {
      if (settled) return
      settled = true
      clearPendingVerify()
      if (connections.get(tabId) === conn) connections.delete(tabId)
      client.end()
      destroyJumps()
      resolve(
        hostRejected
          ? { ok: false, error: '已拒绝信任该主机密钥' }
          : { ok: false, ...describeError(err) }
      )
    }
    conn.cancel = () => fail(new Error('已取消'))

    config.hostVerifier = createHostVerifier(wc, tabId, conn, ep.host, ep.port, () => {
      hostRejected = true
    })

    client.on('ready', () => {
      client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
        if (err) return fail(err)
        settled = true
        conn.stream = stream
        if (sessionId) touchSession(sessionId)
        const decoder = new StringDecoder('utf8')
        const forward = (chunk: Buffer): void => pushTerminalOutput(wc, tabId, decoder.write(chunk))
        stream.on('data', forward)
        stream.stderr.on('data', forward)
        stream.on('close', () => client.end())

        // Start any port-forwarding rules marked autoStart in the background.
        for (const rule of ep.portForwards ?? []) {
          if (rule.autoStart) {
            startTunnel(wc, tabId, client, rule).catch(() => {
              // Individual tunnel errors surface via tunnels:update / user dialog.
            })
          }
        }
        resolve({ ok: true })
      })
    })
    client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) =>
      finish(prompts.map(() => ep.secret ?? ''))
    )
    client.on('error', (err) => {
      if (!settled) fail(err)
      else lastError = describeError(err).error
    })
    client.on('close', () => {
      clearPendingVerify()
      destroyJumps()
      if (connections.get(tabId) === conn) connections.delete(tabId)
      if (!settled) fail(new Error('连接已关闭'))
      else if (conn.stream && !conn.disposed) {
        flushTerminalOutput(tabId)
        cancelTabTransfers(tabId)
        closeTabTunnels(tabId)
        clearMonitorCache(tabId)
        stopRecording(tabId)
        send(wc, 'ssh:closed', tabId, lastError)
      }
    })
    // Disable Nagle: otherwise each keystroke typed while an earlier one is still unacknowledged
    // waits for that ACK, adding up to a full round trip of input lag on slow links.
    client.on('connect', () => client.setNoDelay(true))

    const boot = async (): Promise<void> => {
      if (ep.jumpSessionId) {
        const visited = new Set<string>(sessionId ? [sessionId] : [])
        config.sock = await openJumpChannel(
          wc,
          tabId,
          conn,
          ep.jumpSessionId,
          ep.host,
          ep.port,
          visited,
          () => {
            hostRejected = true
          }
        )
      }
      if (conn.disposed || settled) return
      client.connect(config)
    }

    boot().catch((err) => fail(err as SshError))
  })
}

export function connectShell(
  wc: WebContents,
  tabId: string,
  sessionId: string,
  cols: number,
  rows: number,
  secretOverride?: string
): Promise<ConnectResult> {
  const session = getSession(sessionId)
  if (!session) return Promise.resolve({ ok: false, error: '会话不存在或已被删除' })
  const secret = secretOverride ?? getSecret(sessionId)
  return connectEndpoint(wc, tabId, { ...session, secret }, cols, rows, sessionId)
}

export function connectDirectShell(
  wc: WebContents,
  tabId: string,
  target: QuickConnectTarget,
  cols: number,
  rows: number,
  secret?: string
): Promise<ConnectResult> {
  return connectEndpoint(
    wc,
    tabId,
    {
      host: target.host,
      port: target.port,
      username: target.username,
      authType: target.authType ?? 'password',
      privateKeyPath: target.privateKeyPath,
      secret
    },
    cols,
    rows
  )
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
  closeTabTunnels(tabId)
  clearMonitorCache(tabId)
  stopRecording(tabId)
  conn.cancel?.()
  // end() waits for a pending TCP handshake to time out; destroy() drops the socket right away.
  if (!conn.stream) conn.client.destroy()
  else conn.client.end()
  for (const j of conn.jumps) {
    try {
      j.destroy()
    } catch {
      // ignore
    }
  }
  conn.jumps = []
}

export function closeAllShells(): void {
  for (const id of [...connections.keys()]) closeShell(id)
}
