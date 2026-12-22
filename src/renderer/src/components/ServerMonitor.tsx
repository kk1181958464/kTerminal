import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { Activity, ArrowDown, ArrowUp, Cpu, HardDrive, MemoryStick, X } from 'lucide-react'
import type { ServerMetrics } from '../../../shared/types'
import { formatSize } from '../format'
import { useSettings } from '../settings'

function Bar({ percent }: { percent: number }): React.JSX.Element {
  const clamped = Math.min(100, Math.max(0, percent))
  return (
    <span className="h-1.5 w-10 overflow-hidden rounded-full bg-fg/10">
      <span
        style={{ width: `${clamped}%` }}
        className={clsx(
          'block h-full rounded-full transition-[width] duration-300',
          clamped >= 85 ? 'bg-err' : clamped >= 65 ? 'bg-warn' : 'bg-accent'
        )}
      />
    </span>
  )
}

export function ServerMonitor({
  paneId,
  active,
  connected
}: {
  paneId: string
  active: boolean
  connected: boolean
}): React.JSX.Element | null {
  const showMonitor = useSettings((s) => s.showMonitor)
  const setSettings = useSettings((s) => s.set)
  const [metrics, setMetrics] = useState<ServerMetrics | null>(null)
  const [unsupported, setUnsupported] = useState(false)

  useEffect(() => {
    if (!showMonitor || !active || !connected) return
    let stopped = false
    let misses = 0

    const poll = async (): Promise<void> => {
      const m = await window.api.monitor.sample(paneId).catch(() => null)
      if (stopped) return
      if (m) {
        misses = 0
        setUnsupported(false)
        setMetrics(m)
      } else if (++misses >= 2) {
        setUnsupported(true)
      }
    }

    poll()
    const timer = setInterval(poll, 3000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [paneId, active, connected, showMonitor])

  if (!showMonitor || !connected || unsupported) return null

  const memPct = metrics && metrics.memTotal ? (metrics.memUsed / metrics.memTotal) * 100 : 0
  const diskPct = metrics && metrics.diskTotal ? (metrics.diskUsed / metrics.diskTotal) * 100 : 0

  return (
    <div className="flex h-7 shrink-0 items-center gap-4 border-b border-line bg-panel/45 px-3 text-[11px] text-dim tabular-nums">
      <span className="flex items-center gap-1.5 text-fg/80">
        <Activity size={12} className="text-accent" />
        状态
      </span>
      {!metrics ? (
        <span className="text-dim/70">正在采集服务器指标…</span>
      ) : (
        <>
          <span className="flex items-center gap-1.5" title="CPU 使用率">
            <Cpu size={11} />
            <Bar percent={metrics.cpu} />
            <span>{metrics.cpu.toFixed(0)}%</span>
          </span>
          <span
            className="flex items-center gap-1.5"
            title={`内存：${formatSize(metrics.memUsed)} / ${formatSize(metrics.memTotal)}`}
          >
            <MemoryStick size={11} />
            <Bar percent={memPct} />
            <span>
              {formatSize(metrics.memUsed)} / {formatSize(metrics.memTotal)}
            </span>
          </span>
          {metrics.diskTotal > 0 && (
            <span
              className="hidden items-center gap-1.5 sm:flex"
              title={`根分区：${formatSize(metrics.diskUsed)} / ${formatSize(metrics.diskTotal)}`}
            >
              <HardDrive size={11} />
              <Bar percent={diskPct} />
              <span>{diskPct.toFixed(0)}%</span>
            </span>
          )}
          <span className="hidden md:inline" title="1 / 5 / 15 分钟平均负载">
            Load {metrics.load.map((v) => v.toFixed(2)).join(' ')}
          </span>
          <span className="hidden items-center gap-2 lg:flex" title="网络吞吐速率">
            <span className="flex items-center gap-0.5 text-ok">
              <ArrowDown size={11} />
              {formatSize(metrics.rxRate)}/s
            </span>
            <span className="flex items-center gap-0.5 text-accent">
              <ArrowUp size={11} />
              {formatSize(metrics.txRate)}/s
            </span>
          </span>
        </>
      )}
      <button
        title="隐藏服务器状态监控栏"
        onClick={() => setSettings({ showMonitor: false })}
        className="icon-btn ml-auto h-5 w-5"
      >
        <X size={11} />
      </button>
    </div>
  )
}
