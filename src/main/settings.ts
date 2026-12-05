import { app } from 'electron'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { writeJsonAtomic } from './atomic'

export interface Settings {
  editorPath?: string
  closeToTray?: boolean
  trayHintShown?: boolean
}

const filePath = (): string => join(app.getPath('userData'), 'settings.json')

export function getSettings(): Settings {
  if (!existsSync(filePath())) return {}
  try {
    return JSON.parse(readFileSync(filePath(), 'utf8'))
  } catch {
    return {}
  }
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch }
  writeJsonAtomic(filePath(), next)
  return next
}
