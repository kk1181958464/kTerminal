import { BrowserWindow, dialog } from 'electron'
import { createWriteStream, writeFileSync, type WriteStream } from 'fs'

// Strip CSI, OSC and simple 2-byte ANSI escapes so saved logs stay clean and grep-friendly.
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g

interface Recording {
  path: string
  stream: WriteStream
}

const recordings = new Map<string, Recording>()

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '')
}

export async function exportTerminalLog(
  win: BrowserWindow,
  defaultName: string,
  content: string
): Promise<string | null> {
  const safe = defaultName.replace(/[\\/:*?"<>|]+/g, '_') || 'terminal'
  const date = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)
  const result = await dialog.showSaveDialog(win, {
    title: '导出终端输出',
    defaultPath: `${safe}-${date}.log`,
    filters: [
      { name: '日志文件', extensions: ['log', 'txt'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  })
  if (result.canceled || !result.filePath) return null
  writeFileSync(result.filePath, content, 'utf8')
  return result.filePath
}

export async function startRecording(
  win: BrowserWindow,
  tabId: string,
  defaultName: string
): Promise<string | null> {
  stopRecording(tabId)
  const safe = defaultName.replace(/[\\/:*?"<>|]+/g, '_') || 'session'
  const date = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)
  const result = await dialog.showSaveDialog(win, {
    title: '选择日志录制保存位置',
    defaultPath: `${safe}-${date}.log`,
    filters: [
      { name: '日志文件', extensions: ['log', 'txt'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  })
  if (result.canceled || !result.filePath) return null
  const stream = createWriteStream(result.filePath, { flags: 'a', encoding: 'utf8' })
  stream.write(`=== kTerminal log started at ${new Date().toLocaleString()} ===\n`)
  recordings.set(tabId, { path: result.filePath, stream })
  return result.filePath
}

export function recordOutput(tabId: string, chunk: string): void {
  const rec = recordings.get(tabId)
  if (!rec) return
  const clean = stripAnsi(chunk).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (clean) rec.stream.write(clean)
}

export function stopRecording(tabId: string): void {
  const rec = recordings.get(tabId)
  if (!rec) return
  recordings.delete(tabId)
  rec.stream.end(`\n=== kTerminal log ended at ${new Date().toLocaleString()} ===\n`)
}

export function stopAllRecordings(): void {
  for (const id of [...recordings.keys()]) stopRecording(id)
}
