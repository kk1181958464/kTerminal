import { app, safeStorage } from 'electron'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import type { Session, SessionInput } from '../shared/types'
import { writeJsonAtomic } from './atomic'

type StoredSession = Omit<Session, 'hasSecret'> & { secret?: string }

const filePath = (): string => join(app.getPath('userData'), 'sessions.json')

function load(): StoredSession[] {
  if (!existsSync(filePath())) return []
  try {
    return JSON.parse(readFileSync(filePath(), 'utf8'))
  } catch {
    return []
  }
}

function persist(list: StoredSession[]): void {
  writeJsonAtomic(filePath(), list)
}

function toSession({ secret, ...rest }: StoredSession): Session {
  return { ...rest, hasSecret: !!secret }
}

export function listSessions(): Session[] {
  return load().map(toSession)
}

export function getSession(id: string): Session | undefined {
  const s = load().find((x) => x.id === id)
  return s && toSession(s)
}

export function getSecret(id: string): string | undefined {
  const secret = load().find((x) => x.id === id)?.secret
  if (!secret || !safeStorage.isEncryptionAvailable()) return undefined
  try {
    return safeStorage.decryptString(Buffer.from(secret, 'base64'))
  } catch {
    // Keyring unavailable or key rotated: let the renderer prompt for the secret again.
    return undefined
  }
}

export function saveSession({ secret, ...input }: SessionInput): Session {
  const list = load()
  const index = input.id ? list.findIndex((x) => x.id === input.id) : -1
  const existing = index >= 0 ? list[index] : undefined
  let encrypted = existing?.secret
  if (secret !== undefined) {
    if (!secret) {
      encrypted = undefined
    } else if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('系统安全存储不可用，无法加密保存密码')
    } else {
      encrypted = safeStorage.encryptString(secret).toString('base64')
    }
  }
  const record: StoredSession = {
    ...existing,
    ...input,
    id: existing?.id ?? randomUUID(),
    secret: encrypted
  }
  if (index >= 0) list[index] = record
  else list.push(record)
  persist(list)
  return toSession(record)
}

export function touchSession(id: string): void {
  const list = load()
  const item = list.find((x) => x.id === id)
  if (!item) return
  item.lastConnectedAt = Date.now()
  persist(list)
}

export function deleteSession(id: string): void {
  persist(load().filter((x) => x.id !== id))
}
