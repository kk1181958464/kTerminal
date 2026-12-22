import clsx from 'clsx'
import { Reorder } from 'framer-motion'
import {
  Ban,
  Columns2,
  CopyPlus,
  Download,
  FolderOpen,
  Monitor,
  PanelLeft,
  PanelRightClose,
  Pencil,
  Plus,
  RotateCw,
  Rows2,
  Search,
  TerminalSquare,
  Unplug,
  X,
  XSquare
} from 'lucide-react'
import {
  errorMessage,
  openMenu,
  openMenuAt,
  requestTabs,
  toast,
  useStore,
  type MenuEntry,
  type Tab
} from '../store'
import { useSettings } from '../settings'
import { StatusDot } from './StatusDot'

export function TitleBar(): React.JSX.Element {
  const tabs = useStore((s) => s.tabs)
  const sessions = useStore((s) => s.sessions)
  const activeTabId = useStore((s) => s.activeTabId)
  const setActiveTab = useStore((s) => s.setActiveTab)
  const closeTab = useStore((s) => s.closeTab)
  const reorderTabs = useStore((s) => s.reorderTabs)
  const openTab = useStore((s) => s.openTab)
  const openDialog = useStore((s) => s.openDialog)
  const loadSessions = useStore((s) => s.loadSessions)
  const splitTab = useStore((s) => s.splitTab)
  const localShells = useStore((s) => s.localShells)
  const openLocalTab = useStore((s) => s.openLocalTab)
  const openLocalTabIn = useStore((s) => s.openLocalTabIn)
  const setCommandPaletteOpen = useStore((s) => s.setCommandPaletteOpen)
  const collapsed = useSettings((s) => s.sidebarCollapsed)
  const setSettings = useSettings((s) => s.set)
  const mac = window.electron.process.platform === 'darwin'

  const quickConnect = (el: HTMLElement): void => {
    const items: MenuEntry[] = []
    if (localShells.length) {
      items.push({ header: '本地终端' })
      items.push(
        ...localShells.map((shell) => ({
          label: shell.name,
          icon: Monitor,
          onClick: () => openLocalTab(shell),
          secondary: {
            icon: FolderOpen,
            title: `在指定目录打开 ${shell.name}…`,
            onClick: () => openLocalTabIn(shell)
          }
        }))
      )
    }
    if (sessions.length) {
      if (items.length) items.push('sep')
      items.push({ header: 'SSH 会话' })
      const sorted = [...sessions].sort(
        (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0)
      )
      items.push(
        ...sorted.slice(0, 12).map((s) => ({
          label: s.name,
          hint: `${s.username}@${s.host}`,
          icon: TerminalSquare,
          onClick: () => openTab(s)
        }))
      )
    }
    if (items.length) items.push('sep')
    items.push(
      { label: '新建会话…', icon: Plus, onClick: () => openDialog() },
      {
        label: '从 ~/.ssh/config 导入…',
        icon: Download,
        onClick: async () => {
          try {
            const res = await window.api.sessions.importSshConfig()
            await loadSessions()
            toast(`导入完成：新增 ${res.added} 个会话${res.skipped ? `，跳过 ${res.skipped} 个已存在` : ''}`, 'success')
          } catch (err) {
            toast(`导入失败：${errorMessage(err)}`, 'error')
          }
        }
      }
    )
    openMenuAt(el, items)
  }

  const request = (id: string, action: 'reconnect' | 'disconnect'): void =>
    requestTabs([id], action)

  const tabMenu = (e: React.MouseEvent, tab: Tab): void => {
    const local = tab.kind === 'local'
    const session = sessions.find((s) => s.id === tab.sessionId)
    const index = tabs.findIndex((t) => t.id === tab.id)
    const items: MenuEntry[] = []
    if (tab.status === 'connecting')
      items.push({ label: '取消连接', icon: Ban, onClick: () => request(tab.id, 'disconnect') })
    else if (tab.status === 'connected')
      items.push({ label: local ? '结束进程' : '断开连接', icon: Unplug, onClick: () => request(tab.id, 'disconnect') })
    else items.push({ label: local ? '重新启动' : '重新连接', icon: RotateCw, onClick: () => request(tab.id, 'reconnect') })
    items.push(
      { label: '左右分屏', icon: Columns2, hint: 'Ctrl+Shift+D', onClick: () => splitTab(tab.id, 'row') },
      { label: '上下分屏', icon: Rows2, onClick: () => splitTab(tab.id, 'col') },
      {
        label: '复制标签',
        icon: CopyPlus,
        disabled: !local && !session,
        onClick: () => (local ? openLocalTab(tab.shell, tab.cwd) : session && openTab(session))
      }
    )
    if (session) items.push({ label: '编辑会话', icon: Pencil, onClick: () => openDialog(session) })
    items.push('sep')
    items.push({ label: '关闭', icon: X, hint: '鼠标中键', onClick: () => closeTab(tab.id) })
    items.push({
      label: '关闭其他标签',
      icon: XSquare,
      disabled: tabs.length < 2,
      onClick: () => tabs.filter((t) => t.id !== tab.id).forEach((t) => closeTab(t.id))
    })
    items.push({
      label: '关闭右侧标签',
      icon: PanelRightClose,
      disabled: index === tabs.length - 1,
      onClick: () => tabs.slice(index + 1).forEach((t) => closeTab(t.id))
    })
    setActiveTab(tab.id)
    openMenu(e, items)
  }

  return (
    <header
      className={clsx(
        'drag flex h-10 shrink-0 items-center gap-1.5 bg-app',
        mac ? 'pr-2 pl-[78px]' : 'pr-[140px] pl-2'
      )}
    >
      <button
        title={collapsed ? '显示侧边栏' : '隐藏侧边栏'}
        onClick={() => setSettings({ sidebarCollapsed: !collapsed })}
        className="no-drag icon-btn"
      >
        <PanelLeft size={15} />
      </button>
      <div className="flex shrink-0 items-center gap-2 pr-2 pl-1">
        <div className="grid h-[18px] w-[18px] place-items-center rounded-[5px] bg-accent text-accent-fg">
          <TerminalSquare size={11} strokeWidth={2.5} />
        </div>
        <span className="text-[13px] font-semibold tracking-tight">kTerminal</span>
      </div>
      {tabs.length > 0 && <div className="mx-1 h-4 w-px shrink-0 bg-line" />}

      <Reorder.Group
        as="div"
        axis="x"
        values={tabs}
        onReorder={reorderTabs}
        className="flex min-w-0 items-center gap-1 overflow-x-auto py-1 scrollbar-none"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId
          return (
            <Reorder.Item
              as="div"
              key={tab.id}
              value={tab}
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.92 }}
              whileDrag={{ scale: 1.04, zIndex: 10 }}
              transition={{ type: 'spring', stiffness: 500, damping: 35 }}
              onPointerDown={() => setActiveTab(tab.id)}
              onAuxClick={(e) => e.button === 1 && closeTab(tab.id)}
              onContextMenu={(e) => tabMenu(e, tab)}
              className={clsx(
                'no-drag group relative flex h-7 max-w-[200px] min-w-[110px] shrink-0 cursor-default items-center gap-2 overflow-hidden rounded-lg border pr-1 pl-2.5 text-[12.5px] transition-colors',
                active
                  ? 'border-line bg-term text-fg shadow-[0_1px_2px_rgb(0_0_0/0.15)]'
                  : 'border-transparent text-dim hover:bg-fg/[0.05] hover:text-fg'
              )}
            >
              {tab.color && (
                <span
                  style={{ background: tab.color }}
                  className="absolute inset-x-2 top-0 h-[2px] rounded-b-full opacity-90"
                />
              )}
              <StatusDot status={tab.status} />
              <span className="truncate">{tab.title}</span>
              {tab.panes.length > 1 && (
                <span className="rounded bg-fg/[0.08] px-1 font-mono text-[9.5px] text-dim">
                  {tab.panes.length}
                </span>
              )}
              {tab.recording && (
                <span
                  title="正在实时录制日志"
                  className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-err"
                />
              )}
              <button
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => closeTab(tab.id)}
                className={clsx(
                  'ml-auto grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded-md transition hover:bg-fg/10',
                  active ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-70'
                )}
              >
                <X size={12} />
              </button>
            </Reorder.Item>
          )
        })}
      </Reorder.Group>

      <button
        title="新建连接"
        onClick={(e) => quickConnect(e.currentTarget)}
        className="no-drag icon-btn"
      >
        <Plus size={15} />
      </button>

      <button
        title={`命令面板 (${mac ? '⌘K' : 'Ctrl+K'})`}
        onClick={() => setCommandPaletteOpen(true)}
        className="no-drag ml-auto flex h-7 cursor-pointer items-center gap-2 rounded-lg border border-line/80 bg-fg/[0.04] px-2.5 text-[11.5px] text-dim transition-colors hover:border-fg/20 hover:bg-fg/[0.08] hover:text-fg"
      >
        <Search size={12} />
        <span className="hidden sm:inline">命令面板</span>
        <kbd className="kbd h-4 min-w-0 px-1 text-[10px]">{mac ? '⌘K' : 'Ctrl+K'}</kbd>
      </button>
    </header>
  )
}
