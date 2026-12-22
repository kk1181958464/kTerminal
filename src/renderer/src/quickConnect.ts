import type { QuickConnectTarget } from '../../shared/types'

/**
 * Parses quick-connect expressions such as:
 * - `root@192.168.1.10`
 * - `ubuntu@example.com:2222`
 * - `ssh -p 2222 admin@10.0.0.5`
 * - `10.0.0.5` (defaults to `root` on port 22)
 */
export function parseQuickConnect(raw: string): QuickConnectTarget | null {
  let text = raw.trim()
  if (!text) return null

  let port = 22
  let username = ''

  if (/^ssh\s+/i.test(text)) {
    text = text.replace(/^ssh\s+/i, '').trim()
    const portMatch = text.match(/(?:^|\s)-p\s*(\d+)(?=\s|$)/)
    if (portMatch) {
      port = Number(portMatch[1])
      text = text.replace(portMatch[0], ' ').trim()
    }
    const userMatch = text.match(/(?:^|\s)-l\s*(\S+)(?=\s|$)/)
    if (userMatch) {
      username = userMatch[1]
      text = text.replace(userMatch[0], ' ').trim()
    }
    // Take the first non-flag token left as target host spec.
    const tokens = text.split(/\s+/).filter((t) => t && !t.startsWith('-'))
    text = tokens[0] ?? ''
  }

  if (!text) return null

  const at = text.lastIndexOf('@')
  if (at > 0) {
    username = text.slice(0, at)
    text = text.slice(at + 1)
  }

  let host = text
  // Handle IPv6 `[::1]:2222` or `host:2222`
  const v6 = text.match(/^\[([^\]]+)\](?::(\d+))?$/)
  if (v6) {
    host = v6[1]
    if (v6[2]) port = Number(v6[2])
  } else {
    const colon = text.lastIndexOf(':')
    if (colon > 0 && text.indexOf(':') === colon) {
      const maybePort = Number(text.slice(colon + 1))
      if (Number.isInteger(maybePort)) {
        host = text.slice(0, colon)
        port = maybePort
      }
    }
  }

  host = host.trim()
  if (!host || /\s/.test(host)) return null
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null

  return {
    host,
    port,
    username: username.trim() || 'root',
    authType: 'password'
  }
}

/** Loose check used by the Command Palette to offer a direct-connect action while typing. */
export function looksLikeHostTarget(raw: string): boolean {
  const s = raw.trim()
  if (!s) return false
  if (/^ssh\s+/i.test(s)) return !!parseQuickConnect(s)
  if (s.includes('@')) return !!parseQuickConnect(s)
  // IPv4 or domain with a dot (e.g., 10.0.0.1, prod.example.com, host:2222)
  if (/^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/.test(s)) return !!parseQuickConnect(s)
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?$/i.test(s)) return !!parseQuickConnect(s)
  return false
}
