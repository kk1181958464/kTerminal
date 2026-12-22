import type { ServerMetrics } from '../shared/types'
import { getClient } from './ssh'

interface PrevSample {
  at: number
  cpuTotal: number
  cpuIdle: number
  rxBytes: number
  txBytes: number
}

const prevSamples = new Map<string, PrevSample>()
const inflight = new Map<string, Promise<ServerMetrics | null>>()

// Single lightweight POSIX shell probe for Linux servers; fails gracefully on non-Linux hosts.
const PROBE_CMD =
  'sh -c \'if [ -r /proc/stat ]; then head -n 1 /proc/stat; echo ---MEM---; grep -E "^(MemTotal|MemAvailable|MemFree|Buffers|Cached):" /proc/meminfo; echo ---LOAD---; cat /proc/loadavg; echo ---UP---; cat /proc/uptime; echo ---NET---; cat /proc/net/dev; echo ---DF---; df -kP / 2>/dev/null | tail -n 1; fi\''

function execProbe(tabId: string): Promise<string | null> {
  return new Promise((resolve) => {
    let client
    try {
      client = getClient(tabId)
    } catch {
      return resolve(null)
    }
    let settled = false
    const done = (val: string | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(val)
    }
    const timer = setTimeout(() => done(null), 4000)
    client.exec(PROBE_CMD, (err, stream) => {
      if (err) return done(null)
      let out = ''
      stream.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8')
      })
      stream.stderr.resume()
      stream.on('close', () => done(out))
      stream.on('error', () => done(null))
    })
  })
}

export function sampleServerMetrics(tabId: string): Promise<ServerMetrics | null> {
  const existing = inflight.get(tabId)
  if (existing) return existing

  const task = (async (): Promise<ServerMetrics | null> => {
    const raw = await execProbe(tabId)
    if (!raw || !raw.includes('---MEM---')) return null

    const now = Date.now()
    const [cpuPart, rest1 = ''] = raw.split('---MEM---')
    const [memPart, rest2 = ''] = rest1.split('---LOAD---')
    const [loadPart, rest3 = ''] = rest2.split('---UP---')
    const [upPart, rest4 = ''] = rest3.split('---NET---')
    const [netPart, dfPart = ''] = rest4.split('---DF---')

    // CPU
    const cpuNums = cpuPart
      .trim()
      .split(/\s+/)
      .slice(1)
      .map(Number)
      .filter((n) => Number.isFinite(n))
    const cpuTotal = cpuNums.reduce((a, b) => a + b, 0)
    const cpuIdle = (cpuNums[3] ?? 0) + (cpuNums[4] ?? 0)

    // Memory (kB -> bytes)
    const memMap: Record<string, number> = {}
    for (const line of memPart.split(/\r?\n/)) {
      const m = line.match(/^(\w+):\s+(\d+)/)
      if (m) memMap[m[1]] = Number(m[2]) * 1024
    }
    const memTotal = memMap.MemTotal ?? 0
    const memAvail =
      memMap.MemAvailable ?? (memMap.MemFree ?? 0) + (memMap.Buffers ?? 0) + (memMap.Cached ?? 0)
    const memUsed = Math.max(0, memTotal - memAvail)

    // Load average
    const loadNums = loadPart.trim().split(/\s+/).slice(0, 3).map(Number)
    const load: [number, number, number] = [loadNums[0] || 0, loadNums[1] || 0, loadNums[2] || 0]

    // Uptime
    const uptime = Number(upPart.trim().split(/\s+/)[0]) || undefined

    // Network (sum non-loopback interfaces)
    let rxBytes = 0
    let txBytes = 0
    for (const line of netPart.split(/\r?\n/)) {
      const colon = line.indexOf(':')
      if (colon < 0) continue
      const iface = line.slice(0, colon).trim()
      if (!iface || iface === 'lo') continue
      const cols = line.slice(colon + 1).trim().split(/\s+/).map(Number)
      if (cols.length >= 9) {
        rxBytes += cols[0] || 0
        txBytes += cols[8] || 0
      }
    }

    // Root filesystem (1K blocks -> bytes)
    const dfCols = dfPart.trim().split(/\s+/)
    const diskTotal = (Number(dfCols[1]) || 0) * 1024
    const diskUsed = (Number(dfCols[2]) || 0) * 1024

    const prev = prevSamples.get(tabId)
    let cpu = 0
    let rxRate = 0
    let txRate = 0
    if (prev && now > prev.at) {
      const dt = (now - prev.at) / 1000
      const dTotal = cpuTotal - prev.cpuTotal
      const dIdle = cpuIdle - prev.cpuIdle
      if (dTotal > 0) cpu = Math.min(100, Math.max(0, ((dTotal - dIdle) / dTotal) * 100))
      rxRate = Math.max(0, (rxBytes - prev.rxBytes) / dt)
      txRate = Math.max(0, (txBytes - prev.txBytes) / dt)
    }
    prevSamples.set(tabId, { at: now, cpuTotal, cpuIdle, rxBytes, txBytes })

    return { cpu, memUsed, memTotal, diskUsed, diskTotal, load, rxRate, txRate, uptime }
  })()

  inflight.set(tabId, task)
  task.finally(() => inflight.delete(tabId))
  return task
}

export function clearMonitorCache(tabId: string): void {
  prevSamples.delete(tabId)
}
