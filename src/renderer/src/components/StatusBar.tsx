import clsx from 'clsx'
import {
  Activity,
  ArrowUpDown,
  Circle,
  Code2,
  Download,
  FolderOpen,
  Network,
  Palette,
  Radio,
  RefreshCw
} from 'lucide-react'
import { requestPaneAction, useStore } from '../store'
import { useSettings } from '../settings'
import { themeLabel } from '../theme'
import { formatSize } from '../format'
import { StatusDot, statusMeta } from './StatusDot'

export function StatusBar(): React.JSX.Element {
  const tab = useStore((s) => s.tabs.find((t) => t.id === s.activeTabId))
  const session = useStore((s) => s.sessions.find((x) => x.id === tab?.sessionId))
  const sessionCount = useStore((s) => s.sessions.length)
  const updateTab = useStore((s) => s.updateTab)
  const transfersOpen = useStore((s) => s.transfersOpen)
  const setTransfersOpen = useStore((s) => s.setTransfersOpen)
  const transfers = useStore((s) => s.transfers)
  const snippetsOpen = useStore((s) => s.snippetsOpen)
  const setSnippetsOpen = useStore((s) => s.setSnippetsOpen)
  const tunnelsOpen = useStore((s) => s.tunnelsOpen)
  const setTunnelsOpen = useStore((s) => s.setTunnelsOpen)
  const tunnelsByTab = useStore((s) => s.tunnelsByTab)
  const broadcast = useStore((s) => s.broadcast)
  const setBroadcast = useStore((s) => s.setBroadcast)

  const active = transfers.filter((t) => t.status === 'running' || t.status === 'queued')
  const total = active.reduce((sum, t) => sum + t.total, 0)
  const done = active.reduce((sum, t) => sum + t.transferred, 0)
  const speed = active.reduce((sum, t) => sum + t.speed, 0)
  const percent = total ? Math.min(100, (done / total) * 100) : 0

  const theme = useSettings((s) => s.theme)
  const showMonitor = useSettings((s) => s.showMonitor)
  const setSettings = useSettings((s) => s.set)
  const setSettingsOpen = useSettings((s) => s.setSettingsOpen)

  const activePane = tab?.panes.find((p) => p.id === tab.activePaneId) ?? tab?.panes[0]
  const activeTunnelCount = activePane ? (tunnelsByTab[activePane.id]?.length ?? 0) : 0
  const hostDisplay = session
    ? `${session.username}@${session.host}:${session.port}`
    : tab?.quickTarget
      ? `${tab.quickTarget.username}@${tab.quickTarget.host}:${tab.quickTarget.port}`
      : null

  return (
    <footer className="flex h-7 shrink-0 items-center gap-1 bg-app px-2 text-[11px] text-dim">
      {tab ? (
        <>
          <span className="flex items-center gap-1.5 px-1.5">
            <StatusDot status={tab.status} />
            {statusMeta[tab.status].label}
          </span>
          {tab.kind === 'local' ? (
            <span className="max-w-[360px] truncate px-1.5" title={tab.cwd}>
              本地 · {tab.shell?.name}
              {tab.cwd && ` · ${tab.cwd}`}
            </span>
          ) : (
            hostDisplay && <span className="px-1.5 font-mono">{hostDisplay}</span>
          )}
          {tab.cols && tab.status === 'connected' && (
            <span className="hidden px-1.5 tabular-nums sm:inline">
              {tab.cols}×{tab.rows}
            </span>
          )}
          {tab.kind === 'ssh' && tab.latency !== undefined && tab.status === 'connected' && (
            <span
              title="按键回显延迟"
              className={clsx(
                'px-1.5 tabular-nums',
                tab.latency >= 150 ? 'text-err' : tab.latency >= 50 ? 'text-warn' : ''
              )}
            >
              延迟 {tab.latency}ms
            </span>
          )}
          {activePane?.recording && (
            <button
              title="点击停止实时日志录制"
              onClick={() => requestPaneAction(activePane.id, 'toggle-record')}
              className="flex cursor-pointer items-center gap-1 rounded bg-err/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-err hover:bg-err/25"
            >
              <Circle size={7} className="animate-pulse fill-current" />
              REC
            </button>
          )}
        </>
      ) : (
        <span className="px-1.5">就绪 · {sessionCount} 个会话</span>
      )}

      <span className="ml-auto" />
      <UpdateIndicator />
      {tab && (
        <BarButton
          active={broadcast}
          warn={broadcast}
          title="同步输入：开启后按键将广播到所有已连接终端"
          onClick={() => setBroadcast(!broadcast)}
          icon={<Radio size={12} />}
          label="同步"
        />
      )}
      <BarButton
        snippetsToggle
        active={snippetsOpen}
        title="快捷命令片段库"
        onClick={() => setSnippetsOpen(!snippetsOpen)}
        icon={<Code2 size={12} />}
        label="片段"
      />
      {tab?.kind === 'ssh' && tab.status === 'connected' && (
        <>
          <BarButton
            active={showMonitor}
            title="服务器 CPU / 内存 / 磁盘 / 网络状态监控栏"
            onClick={() => setSettings({ showMonitor: !showMonitor })}
            icon={<Activity size={12} />}
            label="监控"
          />
          <BarButton
            active={tunnelsOpen || activeTunnelCount > 0}
            title="SSH 端口转发 (-L / -R / SOCKS5)"
            onClick={() => setTunnelsOpen(!tunnelsOpen)}
            icon={<Network size={12} />}
            label="转发"
            badge={activeTunnelCount}
          />
        </>
      )}
      <span className="hidden px-1.5 md:inline">UTF-8</span>
      <BarButton
        title="切换主题"
        onClick={() => setSettingsOpen(true)}
        icon={<Palette size={12} />}
        label={themeLabel(theme)}
      />
      {tab?.kind === 'ssh' && (
        <BarButton
          active={tab.filesOpen}
          onClick={() => updateTab(tab.id, { filesOpen: !tab.filesOpen })}
          icon={<FolderOpen size={12} />}
          label="文件"
        />
      )}
      {(tab || transfers.length > 0) && (
        <BarButton
          toggle
          active={transfersOpen}
          onClick={() => setTransfersOpen(!transfersOpen)}
          icon={<ArrowUpDown size={12} />}
          label="传输"
          badge={active.length}
        >
          {active.length > 0 && (
            <span className="flex items-center gap-1.5 tabular-nums">
              <span className="h-1 w-14 overflow-hidden rounded-full bg-fg/10">
                <span
                  className="block h-full rounded-full bg-accent transition-[width] duration-300"
                  style={{ width: `${percent}%` }}
                />
              </span>
              {percent.toFixed(0)}%{speed > 0 && ` · ${formatSize(speed)}/s`}
            </span>
          )}
        </BarButton>
      )}
    </footer>
  )
}

function UpdateIndicator(): React.JSX.Element | null {
  const update = useStore((s) => s.update)
  if (update.state === 'downloading')
    return (
      <span className="flex items-center gap-1.5 px-1.5 tabular-nums" title={`正在下载 v${update.version}`}>
        <Download size={12} className="text-accent" />
        下载更新 {Math.floor(update.percent ?? 0)}%
      </span>
    )
  if (update.state === 'ready')
    return (
      <BarButton
        active
        title="重启应用以完成更新"
        onClick={() => window.api.update.install()}
        icon={<RefreshCw size={12} />}
        label={`重启以更新 v${update.version}`}
      />
    )
  if (update.state === 'available')
    return (
      <BarButton
        active
        title="前往下载页面"
        onClick={() => window.api.update.openReleasePage()}
        icon={<Download size={12} />}
        label={`新版本 v${update.version}`}
      />
    )
  return null
}

function BarButton({
  active,
  warn,
  onClick,
  icon,
  label,
  badge,
  title,
  toggle,
  snippetsToggle,
  children
}: {
  active?: boolean
  warn?: boolean
  onClick: () => void
  icon: React.ReactNode
  label: string
  badge?: number
  title?: string
  toggle?: boolean
  snippetsToggle?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      data-transfer-toggle={toggle || undefined}
      data-snippets-toggle={snippetsToggle || undefined}
      title={title}
      onClick={onClick}
      className={clsx(
        'flex h-5 cursor-pointer items-center gap-1.5 rounded-md px-2 transition-colors hover:bg-fg/[0.07] hover:text-fg',
        warn
          ? 'bg-warn/18 text-warn hover:bg-warn/25 hover:text-warn'
          : active && 'bg-accent/12 text-accent hover:bg-accent/18 hover:text-accent'
      )}
    >
      {icon}
      {label}
      {children}
      {!!badge && (
        <span className="grid h-3.5 min-w-3.5 place-items-center rounded-full bg-accent px-1 text-[9.5px] font-semibold text-accent-fg">
          {badge}
        </span>
      )}
    </button>
  )
}
