import type { WebContents } from 'electron'
import net from 'net'
import type { Client } from 'ssh2'
import type { ActiveTunnel, PortForwardRule } from '../shared/types'

interface LiveTunnel {
  id: string
  tabId: string
  rule: PortForwardRule
  wc: WebContents
  client: Client
  status: 'active' | 'error'
  connections: number
  error?: string
  server?: net.Server
  remoteBound?: { bindHost: string; bindPort: number }
}

const tabTunnels = new Map<string, Map<string, LiveTunnel>>()
const remoteDispatchers = new WeakMap<Client, Map<string, LiveTunnel>>()

function toPublic(t: LiveTunnel): ActiveTunnel {
  return {
    id: t.id,
    tabId: t.tabId,
    rule: t.rule,
    status: t.status,
    connections: t.connections,
    error: t.error
  }
}

function emitUpdate(tabId: string, wc?: WebContents): void {
  const map = tabTunnels.get(tabId)
  const list = map ? [...map.values()].map(toPublic) : []
  const targetWc = wc ?? (map ? [...map.values()][0]?.wc : undefined)
  if (targetWc && !targetWc.isDestroyed()) targetWc.send('tunnels:update', tabId, list)
}

export function listTunnels(tabId: string): ActiveTunnel[] {
  const map = tabTunnels.get(tabId)
  return map ? [...map.values()].map(toPublic) : []
}

function attachRemoteDispatcher(client: Client): Map<string, LiveTunnel> {
  let routes = remoteDispatchers.get(client)
  if (routes) return routes
  routes = new Map()
  remoteDispatchers.set(client, routes)
  client.on('tcp connection', (info, accept, reject) => {
    const key = `${info.destIP}:${info.destPort}`
    const fallbackKey = `:${info.destPort}`
    const tunnel = routes!.get(key) ?? routes!.get(fallbackKey)
    if (!tunnel || !tunnel.rule.targetHost || !tunnel.rule.targetPort) return reject()
    const channel = accept()
    tunnel.connections++
    emitUpdate(tunnel.tabId, tunnel.wc)
    const sock = net.connect(tunnel.rule.targetPort, tunnel.rule.targetHost)
    const done = (): void => {
      tunnel.connections = Math.max(0, tunnel.connections - 1)
      emitUpdate(tunnel.tabId, tunnel.wc)
    }
    let closed = false
    const cleanup = (): void => {
      if (closed) return
      closed = true
      channel.destroy()
      sock.destroy()
      done()
    }
    channel.pipe(sock)
    sock.pipe(channel)
    channel.on('error', cleanup)
    channel.on('close', cleanup)
    sock.on('error', cleanup)
    sock.on('close', cleanup)
  })
  return routes
}

/** Minimal RFC 1928 SOCKS5 (no-auth CONNECT) handler forwarding over an SSH client. */
function handleSocks5(socket: net.Socket, tunnel: LiveTunnel): void {
  let stage: 'greeting' | 'request' | 'piping' = 'greeting'
  let buf = Buffer.alloc(0)

  const fail = (replyCode = 0x01): void => {
    if (!socket.destroyed) socket.end(Buffer.from([0x05, replyCode, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
  }

  const onData = (chunk: Buffer): void => {
    if (stage === 'piping') return
    buf = Buffer.concat([buf, chunk])

    if (stage === 'greeting') {
      if (buf.length < 2) return
      if (buf[0] !== 0x05) {
        socket.destroy()
        return
      }
      const nMethods = buf[1]
      if (buf.length < 2 + nMethods) return
      buf = buf.subarray(2 + nMethods)
      socket.write(Buffer.from([0x05, 0x00]))
      stage = 'request'
      if (!buf.length) return
    }

    if (stage === 'request') {
      if (buf.length < 4) return
      if (buf[0] !== 0x05 || buf[1] !== 0x01) return fail(0x07) // only CONNECT supported
      const atyp = buf[3]
      let host: string
      let offset = 4
      if (atyp === 0x01) {
        if (buf.length < offset + 6) return
        host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`
        offset += 4
      } else if (atyp === 0x03) {
        if (buf.length < offset + 1) return
        const len = buf[4]
        if (buf.length < offset + 1 + len + 2) return
        host = buf.subarray(5, 5 + len).toString('utf8')
        offset += 1 + len
      } else if (atyp === 0x04) {
        if (buf.length < offset + 18) return
        const parts: string[] = []
        for (let i = 0; i < 16; i += 2) parts.push(buf.readUInt16BE(offset + i).toString(16))
        host = parts.join(':')
        offset += 16
      } else {
        return fail(0x08)
      }
      const port = buf.readUInt16BE(offset)
      const leftover = buf.subarray(offset + 2)
      stage = 'piping'
      socket.off('data', onData)

      tunnel.client.forwardOut(
        socket.remoteAddress || '127.0.0.1',
        socket.remotePort || 0,
        host,
        port,
        (err, channel) => {
          if (err) return fail(0x05)
          socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
          tunnel.connections++
          emitUpdate(tunnel.tabId, tunnel.wc)
          if (leftover.length) channel.write(leftover)
          let closed = false
          const cleanup = (): void => {
            if (closed) return
            closed = true
            channel.destroy()
            socket.destroy()
            tunnel.connections = Math.max(0, tunnel.connections - 1)
            emitUpdate(tunnel.tabId, tunnel.wc)
          }
          socket.pipe(channel)
          channel.pipe(socket)
          socket.on('error', cleanup)
          socket.on('close', cleanup)
          channel.on('error', cleanup)
          channel.on('close', cleanup)
        }
      )
    }
  }

  socket.on('data', onData)
  socket.on('error', () => socket.destroy())
}

export async function startTunnel(
  wc: WebContents,
  tabId: string,
  client: Client,
  rule: PortForwardRule
): Promise<ActiveTunnel> {
  await stopTunnel(tabId, rule.id)

  const bindHost = rule.bindHost.trim() || '127.0.0.1'
  const tunnel: LiveTunnel = {
    id: rule.id,
    tabId,
    rule: { ...rule, bindHost },
    wc,
    client,
    status: 'active',
    connections: 0
  }

  if (rule.type === 'remote') {
    if (!rule.targetHost || !rule.targetPort) throw new Error('远程转发需要填写本地目标地址与端口')
    await new Promise<void>((resolve, reject) => {
      client.forwardIn(bindHost, rule.bindPort, (err) => (err ? reject(err) : resolve()))
    })
    const routes = attachRemoteDispatcher(client)
    routes.set(`${bindHost}:${rule.bindPort}`, tunnel)
    routes.set(`:${rule.bindPort}`, tunnel)
    tunnel.remoteBound = { bindHost, bindPort: rule.bindPort }
  } else {
    if (rule.type === 'local' && (!rule.targetHost || !rule.targetPort)) {
      throw new Error('本地转发需要填写远程目标地址与端口')
    }
    const server = net.createServer((socket) => {
      if (rule.type === 'dynamic') {
        handleSocks5(socket, tunnel)
        return
      }
      client.forwardOut(
        socket.remoteAddress || '127.0.0.1',
        socket.remotePort || 0,
        rule.targetHost!,
        rule.targetPort!,
        (err, channel) => {
          if (err) {
            socket.destroy()
            return
          }
          tunnel.connections++
          emitUpdate(tabId, wc)
          let closed = false
          const cleanup = (): void => {
            if (closed) return
            closed = true
            channel.destroy()
            socket.destroy()
            tunnel.connections = Math.max(0, tunnel.connections - 1)
            emitUpdate(tabId, wc)
          }
          socket.pipe(channel)
          channel.pipe(socket)
          socket.on('error', cleanup)
          socket.on('close', cleanup)
          channel.on('error', cleanup)
          channel.on('close', cleanup)
        }
      )
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(rule.bindPort, bindHost, () => {
        server.off('error', reject)
        resolve()
      })
    })
    server.on('error', (err) => {
      tunnel.status = 'error'
      tunnel.error = err.message
      emitUpdate(tabId, wc)
    })
    tunnel.server = server
  }

  let map = tabTunnels.get(tabId)
  if (!map) tabTunnels.set(tabId, (map = new Map()))
  map.set(rule.id, tunnel)
  emitUpdate(tabId, wc)
  return toPublic(tunnel)
}

export async function stopTunnel(tabId: string, ruleId: string): Promise<void> {
  const map = tabTunnels.get(tabId)
  const tunnel = map?.get(ruleId)
  if (!tunnel || !map) return
  map.delete(ruleId)
  if (tunnel.server) tunnel.server.close()
  if (tunnel.remoteBound) {
    const { bindHost, bindPort } = tunnel.remoteBound
    const routes = remoteDispatchers.get(tunnel.client)
    if (routes?.get(`${bindHost}:${bindPort}`) === tunnel) routes.delete(`${bindHost}:${bindPort}`)
    if (routes?.get(`:${bindPort}`) === tunnel) routes.delete(`:${bindPort}`)
    await new Promise<void>((resolve) => {
      try {
        tunnel.client.unforwardIn(bindHost, bindPort, () => resolve())
      } catch {
        resolve()
      }
    })
  }
  emitUpdate(tabId, tunnel.wc)
}

export function closeTabTunnels(tabId: string): void {
  const map = tabTunnels.get(tabId)
  if (!map) return
  let wc: WebContents | undefined
  for (const t of map.values()) {
    wc = t.wc
    if (t.server) t.server.close()
    if (t.remoteBound) {
      const routes = remoteDispatchers.get(t.client)
      routes?.delete(`${t.remoteBound.bindHost}:${t.remoteBound.bindPort}`)
      routes?.delete(`:${t.remoteBound.bindPort}`)
    }
  }
  tabTunnels.delete(tabId)
  if (wc && !wc.isDestroyed()) wc.send('tunnels:update', tabId, [])
}
