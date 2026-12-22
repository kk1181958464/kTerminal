import { app } from 'electron'
import { createHash } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import type { KnownHostRecord } from '../shared/types'
import { writeJsonAtomic } from './atomic'

interface KnownHostEntry {
  keyType: string
  fingerprint: string
  addedAt: string
}

type KnownHostsMap = Record<string, KnownHostEntry>

const filePath = (): string => join(app.getPath('userData'), 'known-hosts.json')

function hostId(host: string, port: number): string {
  const normalized = host.trim().toLowerCase()
  return port === 22 ? normalized : `[${normalized}]:${port}`
}

function load(): KnownHostsMap {
  if (!existsSync(filePath())) return {}
  try {
    const raw = JSON.parse(readFileSync(filePath(), 'utf8'))
    return raw && typeof raw === 'object' ? (raw as KnownHostsMap) : {}
  } catch {
    return {}
  }
}

function parseKeyType(key: Buffer): string {
  if (key.length < 4) return 'unknown'
  const len = key.readUInt32BE(0)
  if (len <= 0 || len > 64 || 4 + len > key.length) return 'unknown'
  return key.toString('ascii', 4, 4 + len)
}

export function fingerprintHostKey(key: Buffer): { keyType: string; fingerprint: string } {
  const digest = createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
  return { keyType: parseKeyType(key), fingerprint: `SHA256:${digest}` }
}

export type HostCheckResult =
  | { status: 'trusted' }
  | { status: 'unknown'; keyType: string; fingerprint: string }
  | { status: 'changed'; keyType: string; fingerprint: string; previousFingerprint: string }

export function checkHostKey(host: string, port: number, key: Buffer): HostCheckResult {
  const { keyType, fingerprint } = fingerprintHostKey(key)
  const existing = load()[hostId(host, port)]
  if (!existing) return { status: 'unknown', keyType, fingerprint }
  if (existing.fingerprint === fingerprint) return { status: 'trusted' }
  return { status: 'changed', keyType, fingerprint, previousFingerprint: existing.fingerprint }
}

export function trustHostKey(host: string, port: number, keyType: string, fingerprint: string): void {
  const map = load()
  map[hostId(host, port)] = { keyType, fingerprint, addedAt: new Date().toISOString() }
  writeJsonAtomic(filePath(), map)
}

export function listKnownHosts(): KnownHostRecord[] {
  return Object.entries(load())
    .map(([hostKey, entry]) => ({ hostKey, ...entry }))
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
}

export function removeKnownHost(hostKey: string): void {
  const map = load()
  if (!(hostKey in map)) return
  delete map[hostKey]
  writeJsonAtomic(filePath(), map)
}

export function clearKnownHosts(): void {
  writeJsonAtomic(filePath(), {})
}
