import { clipboard } from 'electron'
import { mkdirSync, promises as fsp, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join, posix } from 'path'
import { randomUUID } from 'crypto'
import { isLocal } from './pty'
import { getSftp } from './ssh'
import { promisify } from './files'

const LOCAL_DIR = join(tmpdir(), 'kterminal-paste')

export function clipboardHasImageOnly(): boolean {
  const formats = clipboard.availableFormats()
  return formats.some((f) => f.startsWith('image/')) && !formats.includes('text/plain')
}

async function stageBytes(tabId: string, name: string, data: Buffer): Promise<string> {
  if (isLocal(tabId)) {
    mkdirSync(LOCAL_DIR, { recursive: true })
    const path = join(LOCAL_DIR, name)
    writeFileSync(path, data)
    return path
  }
  // SSH tabs: the program reading the path runs on the server, so the file must live there.
  // Restrict permissions to owner-only since /tmp is world-readable on shared hosts.
  const sftp = await getSftp(tabId)
  const remote = posix.join('/tmp', name)
  await promisify((cb) => sftp.writeFile(remote, data, { mode: 0o600 }, cb))
  return remote
}

/** Saves the clipboard image as PNG where the tab's shell can read it; returns that path. */
export async function stageClipboardImage(tabId: string): Promise<string | null> {
  const image = clipboard.readImage()
  if (image.isEmpty()) return null
  const name = `kterminal-clip-${Date.now()}-${randomUUID().slice(0, 6)}.png`
  return stageBytes(tabId, name, image.toPNG())
}

/** Local tabs use the dropped files as-is; SSH tabs stream them to /tmp with 0600 permissions. */
export async function stageDroppedFiles(tabId: string, paths: string[]): Promise<string[]> {
  if (isLocal(tabId)) return paths
  const sftp = await getSftp(tabId)
  const out: string[] = []
  for (const p of paths) {
    const st = await fsp.stat(p)
    if (st.isDirectory()) throw new Error(`不支持直接向终端拖入文件夹（${basename(p)}），请拖入文件面板上传`)
    const remote = posix.join('/tmp', `kterminal-${Date.now()}-${randomUUID().slice(0, 6)}-${basename(p)}`)
    await promisify((cb) => sftp.fastPut(p, remote, cb))
    await promisify((cb) => sftp.chmod(remote, 0o600, cb)).catch(() => {})
    out.push(remote)
  }
  return out
}

export function cleanupPasteDir(): void {
  rmSync(LOCAL_DIR, { recursive: true, force: true })
}
