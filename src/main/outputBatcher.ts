import type { WebContents } from 'electron'
import { recordOutput } from './logger'

interface Bucket {
  wc: WebContents
  buf: string
  timer?: NodeJS.Timeout
}

const FLUSH_MS = 8
const MAX_BUF = 64 * 1024
const buckets = new Map<string, Bucket>()

function emit(wc: WebContents, tabId: string, data: string): void {
  if (data && !wc.isDestroyed()) wc.send('ssh:data', tabId, data)
}

function schedule(tabId: string, b: Bucket): void {
  b.timer = setTimeout(() => {
    if (b.buf) {
      const chunk = b.buf
      b.buf = ''
      emit(b.wc, tabId, chunk)
      // Stay in batched mode for one more window if output is still streaming.
      schedule(tabId, b)
    } else {
      b.timer = undefined
      buckets.delete(tabId)
    }
  }, FLUSH_MS)
}

/**
 * Leading-edge output coalescer: idle keystroke echoes go out immediately (0 ms added latency),
 * while sustained high-throughput bursts are merged into 8 ms / 64 KB IPC frames.
 */
export function pushTerminalOutput(wc: WebContents, tabId: string, chunk: string): void {
  if (!chunk) return
  recordOutput(tabId, chunk)
  let b = buckets.get(tabId)
  if (!b) {
    emit(wc, tabId, chunk)
    b = { wc, buf: '' }
    buckets.set(tabId, b)
    schedule(tabId, b)
    return
  }
  b.wc = wc
  b.buf += chunk
  if (b.buf.length >= MAX_BUF) {
    clearTimeout(b.timer)
    const out = b.buf
    b.buf = ''
    emit(b.wc, tabId, out)
    schedule(tabId, b)
  }
}

/** Flushes any buffered output immediately (call before sending `ssh:closed`). */
export function flushTerminalOutput(tabId: string): void {
  const b = buckets.get(tabId)
  if (!b) return
  clearTimeout(b.timer)
  buckets.delete(tabId)
  if (b.buf) emit(b.wc, tabId, b.buf)
}

/** Discards buffered output when a tab is explicitly closed. */
export function dropTerminalOutput(tabId: string): void {
  const b = buckets.get(tabId)
  if (!b) return
  clearTimeout(b.timer)
  buckets.delete(tabId)
}
