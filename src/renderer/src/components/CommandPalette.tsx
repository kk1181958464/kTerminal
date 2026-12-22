import { useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  Code2,
  Columns2,
  Download,
  FileDown,
  FolderOpen,
  Monitor,
  Network,
  Palette,
  Plus,
  Radio,
  Rows2,
  Search,
  Settings,
  TerminalSquare,
  Zap
} from 'lucide-react'
import {
  errorMessage,
  requestPaneAction,
  sendCommandToTerminal,
  toast,
  useStore
} from '../store'
import { useSettings } from '../settings'
import { looksLikeHostTarget, parseQuickConnect } from '../quickConnect'
import { themes, type ThemeId } from '../theme'

interface PaletteItem {
  id: string
  category: string
  label: string
  hint?: string
  keywords?: string
  icon: React.ComponentType<{ size?: number; className?: string }>
  accent?: boolean
  run: () => void
}

export function CommandPalette(): React.JSX.Element {
  const open = useStore((s) => s.commandPaletteOpen)
  const setOpen = useStore((s) => s.setCommandPaletteOpen)
  const sessions = useStore((s) => s.sessions)
  const localShells = useStore((s) => s.localShells)
  const tabs = useStore((s) => s.tabs)
  const activeTabId = useStore((s) => s.activeTabId)
  const broadcast = useStore((s) => s.broadcast)
  const snippets = useSettings((s) => s.snippets)
  const showMonitor = useSettings((s) => s.showMonitor)
  const transparentAppBg = useSettings((s) => s.transparentAppBg)

  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const close = (): void => {
    setOpen(false)
    setQuery('')
    setSelected(0)
  }

  useEffect(() => {
    if (!open) return
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [open])

  const items = useMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = []
    const q = query.trim()
    const st = useStore.getState()
    const settings = useSettings.getState()
    const activeTab = tabs.find((t) => t.id === activeTabId)
    const activePane = activeTab?.panes.find((p) => p.id === activeTab.activePaneId) ?? activeTab?.panes[0]

    // 1. Direct Quick Connect if input resembles a host/user@host
    if (looksLikeHostTarget(q)) {
      const target = parseQuickConnect(q)
      if (target) {
        out.push({
          id: 'quick-connect',
          category: '快速直连',
          label: `直连 ${target.username}@${target.host}${target.port !== 22 ? `:${target.port}` : ''}`,
          hint: '回车连接',
          icon: Zap,
          accent: true,
          run: () => st.openQuickTab(target)
        })
      }
    }

    // 2. Open tabs
    for (const t of tabs) {
      out.push({
        id: `tab:${t.id}`,
        category: '已打开标签',
        label: t.title,
        hint: t.id === activeTabId ? '当前标签' : t.kind === 'local' ? '本地' : 'SSH',
        keywords: `${t.title} ${t.cwd ?? ''}`,
        icon: t.kind === 'local' ? Monitor : TerminalSquare,
        run: () => st.setActiveTab(t.id)
      })
    }

    // 3. Saved SSH sessions (pinned + most recently connected first)
    const sortedSessions = [...sessions].sort(
      (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0)
    )
    for (const s of sortedSessions) {
      out.push({
        id: `session:${s.id}`,
        category: 'SSH 会话',
        label: s.name,
        hint: `${s.username}@${s.host}${s.port !== 22 ? `:${s.port}` : ''}`,
        keywords: `${s.name} ${s.host} ${s.username} ${s.group}`,
        icon: TerminalSquare,
        run: () => st.openTab(s)
      })
    }

    // 4. Local shells
    for (const sh of localShells) {
      out.push({
        id: `shell:${sh.id}`,
        category: '本地终端',
        label: sh.name,
        hint: '打开本地终端',
        keywords: `local shell ${sh.name}`,
        icon: Monitor,
        run: () => st.openLocalTab(sh)
      })
      out.push({
        id: `shell-dir:${sh.id}`,
        category: '本地终端',
        label: `在指定目录打开 ${sh.name}…`,
        hint: '选择目录',
        keywords: `folder dir directory ${sh.name}`,
        icon: FolderOpen,
        run: () => void st.openLocalTabIn(sh)
      })
    }

    // 5. Snippets (when a connected terminal exists)
    if (activePane?.status === 'connected') {
      for (const sn of snippets) {
        out.push({
          id: `snippet:${sn.id}`,
          category: '命令片段',
          label: sn.name,
          hint: sn.command,
          keywords: `${sn.name} ${sn.group} ${sn.command}`,
          icon: Code2,
          run: () => {
            sendCommandToTerminal(sn.command, sn.sendEnter, false)
            toast(`已发送：${sn.name}`, 'info')
          }
        })
      }
    }

    // 6. Actions
    if (activeTab) {
      out.push(
        {
          id: 'act:split-row',
          category: '终端操作',
          label: '左右分屏',
          hint: 'Ctrl+Shift+D',
          keywords: 'split horizontal pane 分屏',
          icon: Columns2,
          run: () => st.splitTab(activeTab.id, 'row')
        },
        {
          id: 'act:split-col',
          category: '终端操作',
          label: '上下分屏',
          keywords: 'split vertical pane 分屏',
          icon: Rows2,
          run: () => st.splitTab(activeTab.id, 'col')
        },
        {
          id: 'act:broadcast',
          category: '终端操作',
          label: broadcast ? '关闭同步输入（广播模式）' : '开启同步输入（广播到所有已连接终端）',
          keywords: 'broadcast multi sync 广播 同步输入',
          icon: Radio,
          run: () => {
            st.setBroadcast(!broadcast)
            toast(!broadcast ? '已开启同步输入：按键将同时发送到所有已连接终端' : '已关闭同步输入', 'info')
          }
        }
      )
      if (activePane) {
        out.push(
          {
            id: 'act:search',
            category: '终端操作',
            label: '在当前终端中查找',
            hint: 'Ctrl+Shift+F',
            keywords: 'search find 查找',
            icon: Search,
            run: () => requestPaneAction(activePane.id, 'search')
          },
          {
            id: 'act:export-log',
            category: '终端操作',
            label: '导出当前终端输出到日志文件…',
            keywords: 'export log save 导出 日志',
            icon: FileDown,
            run: () => requestPaneAction(activePane.id, 'export-log')
          },
          {
            id: 'act:record-log',
            category: '终端操作',
            label: activePane.recording ? '停止实时日志录制' : '开始实时日志录制…',
            keywords: 'record log 录制 日志',
            icon: FileDown,
            run: () => requestPaneAction(activePane.id, 'toggle-record')
          }
        )
      }
      if (activeTab.kind === 'ssh' && activeTab.status === 'connected') {
        out.push(
          {
            id: 'act:tunnels',
            category: '终端操作',
            label: '管理 SSH 端口转发（-L / -R / SOCKS5）',
            keywords: 'tunnel port forward socks proxy 端口转发',
            icon: Network,
            run: () => st.setTunnelsOpen(true)
          },
          {
            id: 'act:monitor',
            category: '终端操作',
            label: showMonitor ? '隐藏服务器状态监控栏' : '显示服务器状态监控栏',
            keywords: 'monitor cpu memory disk 监控',
            icon: Activity,
            run: () => settings.set({ showMonitor: !showMonitor })
          }
        )
      }
    }

    out.push(
      {
        id: 'act:new-session',
        category: '全局操作',
        label: '新建 SSH 会话…',
        keywords: 'new session host 新建 会话',
        icon: Plus,
        run: () => st.openDialog()
      },
      {
        id: 'act:import-ssh-config',
        category: '全局操作',
        label: '从 ~/.ssh/config 导入会话',
        keywords: 'import ssh config 导入',
        icon: Download,
        run: async () => {
          try {
            const res = await window.api.sessions.importSshConfig()
            await st.loadSessions()
            toast(`导入完成：新增 ${res.added} 个会话${res.skipped ? `，跳过 ${res.skipped} 个已存在` : ''}`, 'success')
          } catch (err) {
            toast(`导入失败：${errorMessage(err)}`, 'error')
          }
        }
      },
      {
        id: 'act:snippets',
        category: '全局操作',
        label: '打开快捷命令片段库',
        keywords: 'snippet commands 片段 命令',
        icon: Code2,
        run: () => st.setSnippetsOpen(true)
      },
      {
        id: 'act:transparent-app-bg',
        category: '全局操作',
        label: `切换穿透应用黑色背景（当前：${transparentAppBg === 'off' ? '关闭' : transparentAppBg === 'black' ? '仅纯黑' : '深色背景'}）`,
        keywords: 'transparent background tui grok claude 黑色背景 穿透 透明',
        icon: Palette,
        run: () => {
          const order = ['black', 'dark', 'off'] as const
          const next = order[(order.indexOf(transparentAppBg) + 1) % order.length]
          settings.set({ transparentAppBg: next })
          toast(
            `穿透应用黑色背景已切换为：${next === 'off' ? '关闭' : next === 'black' ? '仅纯黑' : '深色背景'}`,
            'info'
          )
        }
      },
      {
        id: 'act:settings',
        category: '全局操作',
        label: '打开设置',
        hint: 'Ctrl+,',
        keywords: 'settings preferences 设置',
        icon: Settings,
        run: () => settings.setSettingsOpen(true)
      }
    )

    // 7. Built-in themes
    for (const [id, def] of Object.entries(themes)) {
      out.push({
        id: `theme:${id}`,
        category: '切换主题',
        label: `主题：${def.name}`,
        keywords: `theme color ${id} ${def.name}`,
        icon: Palette,
        run: () => settings.set({ theme: id as ThemeId })
      })
    }

    if (!q) return out
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    return out.filter((item) => {
      if (item.id === 'quick-connect') return true
      const hay = `${item.label} ${item.hint ?? ''} ${item.category} ${item.keywords ?? ''}`.toLowerCase()
      return terms.every((term) => hay.includes(term))
    })
  }, [query, sessions, localShells, tabs, activeTabId, broadcast, snippets, showMonitor, transparentAppBg])

  const clamped = items.length ? Math.min(selected, items.length - 1) : -1

  useEffect(() => {
    if (!open || clamped < 0) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${clamped}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [open, clamped])

  const execute = (item: PaletteItem | undefined): void => {
    if (!item) return
    close()
    item.run()
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          onMouseDown={(e) => e.target === e.currentTarget && close()}
          className="fixed inset-0 z-[65] flex items-start justify-center bg-black/45 pt-[13vh] backdrop-blur-[2px]"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -8 }}
            transition={{ type: 'spring', stiffness: 480, damping: 36 }}
            className="flex w-[min(560px,92vw)] flex-col overflow-hidden rounded-2xl border border-line bg-card/95 shadow-[0_24px_80px_-16px_rgb(0_0_0/0.6)] backdrop-blur-xl"
          >
            <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
              <Search size={15} className="shrink-0 text-dim" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setSelected(0)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    close()
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    if (items.length) setSelected((s) => (s + 1) % items.length)
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    if (items.length) setSelected((s) => (s - 1 + items.length) % items.length)
                  } else if (e.key === 'Enter') {
                    e.preventDefault()
                    execute(items[clamped])
                  }
                }}
                placeholder="搜索会话、命令、主题，或输入 user@host 直连…"
                className="flex-1 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-dim/60"
              />
              <kbd className="kbd">Esc</kbd>
            </div>

            <div ref={listRef} className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
              {items.length === 0 ? (
                <p className="py-10 text-center text-xs text-dim">没有匹配的结果</p>
              ) : (
                items.map((item, idx) => {
                  const showHeader = idx === 0 || items[idx - 1].category !== item.category
                  const active = idx === clamped
                  return (
                    <div key={item.id}>
                      {showHeader && (
                        <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-semibold tracking-wider text-dim/70">
                          {item.category}
                        </div>
                      )}
                      <button
                        data-idx={idx}
                        onMouseEnter={() => setSelected(idx)}
                        onClick={() => execute(item)}
                        className={clsx(
                          'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors',
                          active ? 'bg-accent/15 text-fg' : 'text-fg/90 hover:bg-fg/[0.05]'
                        )}
                      >
                        <item.icon
                          size={14}
                          className={clsx('shrink-0', item.accent || active ? 'text-accent' : 'text-dim')}
                        />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.hint && (
                          <span className="max-w-[220px] truncate font-mono text-[11px] text-dim">
                            {item.hint}
                          </span>
                        )}
                      </button>
                    </div>
                  )
                })
              )}
            </div>

            <div className="flex items-center gap-4 border-t border-line bg-panel/40 px-4 py-2 text-[11px] text-dim">
              <span>↑↓ 选择</span>
              <span>Enter 执行</span>
              <span className="ml-auto">支持直接输入 user@host:port 回车直连</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
