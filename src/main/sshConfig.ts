import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { homedir, userInfo } from 'os'
import { dirname, isAbsolute, join, resolve } from 'path'
import type { SshConfigImportResult } from '../shared/types'
import { listSessions, saveSession } from './store'

interface ParsedHost {
  alias: string
  hostName?: string
  port?: number
  user?: string
  identityFile?: string
  proxyJump?: string
}

function expandHome(p: string): string {
  const cleaned = p.replace(/^["']|["']$/g, '')
  if (cleaned === '~') return homedir()
  if (cleaned.startsWith('~/') || cleaned.startsWith('~\\')) return join(homedir(), cleaned.slice(2))
  return cleaned
}

function resolveIncludePaths(pattern: string, baseDir: string): string[] {
  const expanded = expandHome(pattern)
  const full = isAbsolute(expanded) ? expanded : resolve(baseDir, expanded)
  if (!full.includes('*')) return existsSync(full) ? [full] : []
  const dir = dirname(full)
  if (!existsSync(dir)) return []
  const base = full.slice(dir.length + 1)
  const regex = new RegExp('^' + base.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i')
  try {
    return readdirSync(dir)
      .filter((name) => regex.test(name))
      .map((name) => join(dir, name))
      .filter((p) => {
        try {
          return statSync(p).isFile()
        } catch {
          return false
        }
      })
  } catch {
    return []
  }
}

function parseConfigFile(file: string, visited = new Set<string>()): ParsedHost[] {
  const real = resolve(file)
  if (visited.has(real) || !existsSync(real)) return []
  visited.add(real)

  const hosts: ParsedHost[] = []
  let current: ParsedHost[] = []
  const lines = readFileSync(real, 'utf8').split(/\r?\n/)

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim()
    if (!line) continue
    const m = line.match(/^(\S+)(?:\s*=\s*|\s+)(.+)$/)
    if (!m) continue
    const key = m[1].toLowerCase()
    const val = m[2].trim()

    if (key === 'include') {
      for (const pat of val.split(/\s+/)) {
        for (const inc of resolveIncludePaths(pat, dirname(real))) {
          hosts.push(...parseConfigFile(inc, visited))
        }
      }
      continue
    }

    if (key === 'host') {
      const patterns = val.split(/\s+/).filter((p) => p && !p.startsWith('!') && !/[*?]/.test(p))
      current = patterns.map((alias) => ({ alias }))
      hosts.push(...current)
      continue
    }

    if (key === 'match') {
      current = []
      continue
    }

    for (const h of current) {
      if (key === 'hostname' && !h.hostName) h.hostName = val
      else if (key === 'port' && !h.port) {
        const n = Number(val)
        if (Number.isInteger(n) && n >= 1 && n <= 65535) h.port = n
      } else if (key === 'user' && !h.user) h.user = val
      else if (key === 'identityfile' && !h.identityFile) h.identityFile = expandHome(val)
      else if (key === 'proxyjump' && !h.proxyJump) h.proxyJump = val.split(',')[0].trim()
    }
  }
  return hosts
}

export function importSshConfig(): SshConfigImportResult {
  const configPath = join(homedir(), '.ssh', 'config')
  if (!existsSync(configPath)) throw new Error(`未找到配置文件：${configPath}`)

  const parsed = parseConfigFile(configPath)
  const fallbackUser = (() => {
    try {
      return userInfo().username || 'root'
    } catch {
      return 'root'
    }
  })()

  const existingList = listSessions()
  const dedupKey = (s: { name: string; host: string; port: number; username: string }): string =>
    `${s.name}\n${s.host}\n${s.port}\n${s.username}`
  const existing = new Set(existingList.map(dedupKey))
  const byName = new Map(existingList.map((s) => [s.name, s.id]))

  let added = 0
  let skipped = 0
  const pendingJumps: { sessionId: string; jumpAlias: string }[] = []

  for (const h of parsed) {
    const host = h.hostName || h.alias
    const port = h.port ?? 22
    const username = h.user || fallbackUser
    const keyPath = h.identityFile && existsSync(h.identityFile) ? h.identityFile : undefined
    const candidate = { name: h.alias, host, port, username }
    if (existing.has(dedupKey(candidate))) {
      skipped++
      continue
    }
    const saved = saveSession({
      name: h.alias,
      group: 'SSH Config',
      host,
      port,
      username,
      authType: keyPath ? 'key' : 'password',
      privateKeyPath: keyPath
    })
    existing.add(dedupKey(candidate))
    byName.set(saved.name, saved.id)
    if (h.proxyJump) pendingJumps.push({ sessionId: saved.id, jumpAlias: h.proxyJump })
    added++
  }

  // Wire up ProxyJump references once all sessions exist.
  if (pendingJumps.length) {
    const all = listSessions()
    for (const { sessionId, jumpAlias } of pendingJumps) {
      const jumpId = byName.get(jumpAlias)
      const target = all.find((s) => s.id === sessionId)
      if (jumpId && target && jumpId !== target.id) {
        saveSession({ ...target, jumpSessionId: jumpId })
      }
    }
  }

  return { added, skipped, total: parsed.length }
}
