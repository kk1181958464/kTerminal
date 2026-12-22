import type { WebContents } from 'electron'
import { createReadStream, createWriteStream, promises as fsp } from 'fs'
import { basename, dirname, extname, join, posix } from 'path'
import { randomUUID } from 'crypto'
import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2'
import type { ConflictPolicy, TransferRequest, TransferTask } from '../shared/types'
import { getClient, getSftp, openSftp } from './ssh'
import { describeFsError, promisify } from './files'

interface Job {
  task: TransferTask
  policy: ConflictPolicy
  wc: WebContents
  sftp?: SFTPWrapper
  canceled?: boolean
  partialLocal?: string
  lastEmit: number
  lastBytes: number
}

type Step = { kind: 'dir'; to: string } | { kind: 'file'; from: string; to: string; size: number }

const MAX_RUNNING = 3
const jobs = new Map<string, Job>()

function emit(job: Job, force = false): void {
  const now = Date.now()
  if (!force && now - job.lastEmit < 150) return
  const elapsed = (now - job.lastEmit) / 1000
  if (job.task.status === 'running' && elapsed > 0) {
    const instant = (job.task.transferred - job.lastBytes) / elapsed
    job.task.speed = job.task.speed ? job.task.speed * 0.6 + instant * 0.4 : instant
  }
  job.lastEmit = now
  job.lastBytes = job.task.transferred
  if (!job.wc.isDestroyed()) job.wc.send('transfer:update', { ...job.task })
}

async function localExists(p: string): Promise<boolean> {
  try {
    await fsp.lstat(p)
    return true
  } catch {
    return false
  }
}

async function remoteExists(sftp: SFTPWrapper, p: string): Promise<boolean> {
  try {
    await promisify<Stats>((cb) => sftp.lstat(p, cb))
    return true
  } catch {
    return false
  }
}

/** Checks which source items already have a namesake in the destination directory. */
export async function checkConflicts(req: TransferRequest): Promise<string[]> {
  const isUpload = req.direction === 'upload'
  const conflicts: string[] = []
  const sftp = isUpload ? await getSftp(req.tabId) : null
  for (const source of req.sources) {
    const name = isUpload ? basename(source) : posix.basename(source)
    const target = isUpload ? posix.join(req.targetDir, name) : join(req.targetDir, name)
    const exists = isUpload ? await remoteExists(sftp!, target) : await localExists(target)
    if (exists) conflicts.push(name)
  }
  return conflicts
}

async function uniqueName(
  dir: string,
  name: string,
  isUpload: boolean,
  sftp: SFTPWrapper
): Promise<string> {
  const ext = extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  for (let i = 1; i < 1000; i++) {
    const candidate = `${stem} (${i})${ext}`
    const full = isUpload ? posix.join(dir, candidate) : join(dir, candidate)
    const exists = isUpload ? await remoteExists(sftp, full) : await localExists(full)
    if (!exists) return full
  }
  const fallback = `${stem} (${Date.now()})${ext}`
  return isUpload ? posix.join(dir, fallback) : join(dir, fallback)
}

export function startTransfer(wc: WebContents, req: TransferRequest): void {
  const isUpload = req.direction === 'upload'
  const policy: ConflictPolicy = req.conflictPolicy ?? 'overwrite'
  for (const source of req.sources) {
    const name = isUpload ? basename(source) : posix.basename(source)
    const task: TransferTask = {
      id: randomUUID(),
      tabId: req.tabId,
      direction: req.direction,
      name,
      source,
      target: isUpload ? posix.join(req.targetDir, name) : join(req.targetDir, name),
      targetDir: req.targetDir,
      isDir: false,
      total: 0,
      transferred: 0,
      speed: 0,
      status: 'queued'
    }
    const job: Job = { task, policy, wc, lastEmit: 0, lastBytes: 0 }
    jobs.set(task.id, job)
    emit(job, true)
  }
  pump()
}

function pump(): void {
  let running = [...jobs.values()].filter((j) => j.task.status === 'running').length
  for (const job of jobs.values()) {
    if (running >= MAX_RUNNING) break
    if (job.task.status !== 'queued') continue
    running++
    run(job)
  }
}

async function planUpload(from: string, to: string, job: Job, seen = new Set<string>()): Promise<Step[]> {
  if (job.canceled) throw new Error('canceled')
  const lst = await fsp.lstat(from)
  let st = lst
  if (lst.isSymbolicLink()) {
    try {
      st = await fsp.stat(from)
    } catch {
      return [] // dangling symlink
    }
  }
  if (!st.isDirectory()) return [{ kind: 'file', from, to, size: st.size }]
  const real = await fsp.realpath(from).catch(() => from)
  if (seen.has(real)) return [] // guard against symlink/junction cycles
  seen.add(real)
  const steps: Step[] = [{ kind: 'dir', to }]
  for (const name of await fsp.readdir(from)) {
    if (job.canceled) throw new Error('canceled')
    steps.push(...(await planUpload(join(from, name), posix.join(to, name), job, seen)))
  }
  return steps
}

async function planDownload(sftp: SFTPWrapper, from: string, to: string, job: Job): Promise<Step[]> {
  if (job.canceled) throw new Error('canceled')
  const st = await promisify<Stats>((cb) => sftp.stat(from, cb))
  if (!st.isDirectory()) return [{ kind: 'file', from, to, size: st.size }]
  const steps: Step[] = [{ kind: 'dir', to }]
  const items = await promisify<FileEntryWithStats[]>((cb) => sftp.readdir(from, cb))
  for (const i of items) {
    if (job.canceled) throw new Error('canceled')
    if (i.filename === '.' || i.filename === '..') continue
    const child = posix.join(from, i.filename)
    if (i.attrs.isDirectory()) steps.push(...(await planDownload(sftp, child, join(to, i.filename), job)))
    else if (!i.attrs.isSymbolicLink() || (await isRemoteFile(sftp, child)))
      steps.push({ kind: 'file', from: child, to: join(to, i.filename), size: i.attrs.size })
  }
  return steps
}

async function isRemoteFile(sftp: SFTPWrapper, path: string): Promise<boolean> {
  try {
    return (await promisify<Stats>((cb) => sftp.stat(path, cb))).isFile()
  } catch {
    return false
  }
}

async function ensureRemoteDir(sftp: SFTPWrapper, path: string): Promise<void> {
  try {
    await promisify((cb) => sftp.mkdir(path, cb))
  } catch (err) {
    const st = await promisify<Stats>((cb) => sftp.stat(path, cb)).catch(() => null)
    if (!st?.isDirectory()) throw err
  }
}

/** Streams a file from `offset` bytes onward to support resuming interrupted transfers. */
function resumeStreamCopy(
  src: NodeJS.ReadableStream,
  dst: NodeJS.WritableStream,
  offset: number,
  onProgress: (bytes: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    let copied = offset
    src.on('data', (chunk: Buffer) => {
      copied += chunk.length
      onProgress(copied)
    })
    src.on('error', reject)
    dst.on('error', reject)
    dst.on('close', () => resolve())
    src.pipe(dst)
  })
}

async function run(job: Job): Promise<void> {
  const { task } = job
  Object.assign(task, { status: 'running', transferred: 0, total: 0, speed: 0, error: undefined })
  job.lastBytes = 0
  emit(job, true)
  try {
    const sftp = (job.sftp = await openSftp(getClient(task.tabId)))
    if (job.canceled) throw new Error('canceled')
    const upload = task.direction === 'upload'

    // Apply top-level rename policy when destination already exists.
    let targetRoot = task.target
    if (job.policy === 'rename') {
      const exists = upload ? await remoteExists(sftp, targetRoot) : await localExists(targetRoot)
      if (exists) {
        targetRoot = await uniqueName(task.targetDir, task.name, upload, sftp)
        task.target = targetRoot
        task.name = upload ? posix.basename(targetRoot) : basename(targetRoot)
      }
    }

    const steps = upload
      ? await planUpload(task.source, targetRoot, job)
      : await planDownload(sftp, task.source, targetRoot, job)
    task.isDir = steps[0]?.kind === 'dir'
    task.total = steps.reduce((sum, s) => sum + (s.kind === 'file' ? s.size : 0), 0)
    emit(job, true)

    let done = 0
    for (const step of steps) {
      if (job.canceled) throw new Error('canceled')
      if (step.kind === 'dir') {
        if (upload) await ensureRemoteDir(sftp, step.to)
        else await fsp.mkdir(step.to, { recursive: true })
        continue
      }

      if (job.policy === 'skip') {
        const exists = upload ? await remoteExists(sftp, step.to) : await localExists(step.to)
        if (exists) {
          done += step.size
          task.transferred = done
          emit(job)
          continue
        }
      }

      const onStep = (transferred: number): void => {
        task.transferred = done + transferred
        emit(job)
      }

      if (upload) {
        // Resume from partial remote file if a previous attempt dropped mid-upload.
        const remotePart = `${step.to}.ktpart`
        const partStat = await promisify<Stats>((cb) => sftp.stat(remotePart, cb)).catch(() => null)
        if (partStat && partStat.size > 0 && partStat.size < step.size) {
          onStep(partStat.size)
          const src = createReadStream(step.from, { start: partStat.size })
          const dst = sftp.createWriteStream(remotePart, { flags: 'a' })
          await resumeStreamCopy(src, dst, partStat.size, onStep)
          await promisify((cb) => sftp.unlink(step.to, cb)).catch(() => {})
          await promisify((cb) => sftp.rename(remotePart, step.to, cb))
        } else {
          await promisify((cb) => sftp.fastPut(step.from, step.to, { step: onStep }, cb))
        }
      } else {
        await fsp.mkdir(dirname(step.to), { recursive: true })
        const localPart = `${step.to}.ktpart`
        const partStat = await fsp.stat(localPart).catch(() => null)
        job.partialLocal = localPart
        if (partStat && partStat.size > 0 && partStat.size < step.size) {
          onStep(partStat.size)
          const src = sftp.createReadStream(step.from, { start: partStat.size })
          const dst = createWriteStream(localPart, { flags: 'a' })
          await resumeStreamCopy(src, dst, partStat.size, onStep)
          await fsp.rename(localPart, step.to)
        } else {
          await promisify((cb) => sftp.fastGet(step.from, localPart, { step: onStep }, cb))
          await fsp.rename(localPart, step.to)
        }
        job.partialLocal = undefined
      }
      done += step.size
      task.transferred = done
      emit(job)
    }
    task.status = 'done'
  } catch (err) {
    task.status = job.canceled ? 'canceled' : 'error'
    if (!job.canceled) task.error = describeFsError(err)
    // Remove partial file only when canceled; keep `.ktpart` on network errors so Retry can resume!
    if (job.canceled && job.partialLocal) {
      await fsp.rm(job.partialLocal, { force: true }).catch(() => {})
    }
  } finally {
    job.sftp?.end()
    job.sftp = undefined
    job.partialLocal = undefined
    task.speed = 0
    emit(job, true)
    pump()
  }
}

export function cancelTransfer(id: string): void {
  const job = jobs.get(id)
  if (!job) return
  if (job.task.status === 'queued') {
    job.task.status = 'canceled'
    emit(job, true)
  } else if (job.task.status === 'running') {
    job.canceled = true
    job.sftp?.end()
  }
}

export function retryTransfer(id: string): void {
  const job = jobs.get(id)
  if (!job || !['error', 'canceled'].includes(job.task.status)) return
  job.canceled = false
  job.task.status = 'queued'
  job.task.error = undefined
  emit(job, true)
  pump()
}

export function cancelTabTransfers(tabId: string): void {
  for (const [id, job] of jobs) {
    if (job.task.tabId === tabId && (job.task.status === 'queued' || job.task.status === 'running')) {
      cancelTransfer(id)
    }
  }
}

export function clearTransfers(): void {
  for (const [id, job] of jobs) {
    if (['done', 'error', 'canceled'].includes(job.task.status)) jobs.delete(id)
  }
}
