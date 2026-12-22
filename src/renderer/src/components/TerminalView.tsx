import '@xterm/xterm/css/xterm.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { AnimatePresence, motion } from 'framer-motion'
import clsx from 'clsx'
import {
  AlertTriangle,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Circle,
  ClipboardPaste,
  Columns2,
  Copy,
  Eraser,
  FileDown,
  FolderOpen,
  KeyRound,
  Loader2,
  Radio,
  RotateCw,
  Rows2,
  Search,
  TextSelect,
  X
} from 'lucide-react'
import type { QuickConnectTarget, Session } from '../../../shared/types'
import {
  errorMessage,
  getConnectedPaneIds,
  toast,
  toSessionInput,
  useStore,
  type MenuEntry,
  type Tab,
  type TabPane
} from '../store'
import { terminalFontFamily, useSettings } from '../settings'
import { resolveThemeId, termColors, terminalTheme, themes } from '../theme'
import { Highlighter } from '../highlight'
import { EchoPredictor } from '../predict'
import { subscribeTerminal } from '../termBus'
import { findTermMatches, type TermMatch } from '../termSearch'
import { FilePanel } from './FilePanel'
import { ServerMonitor } from './ServerMonitor'

const spring = { type: 'spring', stiffness: 380, damping: 38 } as const
const PANEL_MIN = { right: 300, bottom: 180 }
const RECONNECT_DELAYS = [2, 4, 8, 16, 30]

export function TerminalView({ tab, active }: { tab: Tab; active: boolean }): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  const session = useStore((s) => s.sessions.find((x) => x.id === tab.sessionId))
  const updateTab = useStore((s) => s.updateTab)
  const filePanelHeight = useStore((s) => s.filePanelHeight)
  const setFilePanelHeight = useStore((s) => s.setFilePanelHeight)
  const filePanelWidth = useStore((s) => s.filePanelWidth)
  const setFilePanelWidth = useStore((s) => s.setFilePanelWidth)
  const broadcast = useStore((s) => s.broadcast)
  const setBroadcast = useStore((s) => s.setBroadcast)
  const settings = useSettings()
  const right = settings.filePanelPosition === 'right'
  const [dragSize, setDragSize] = useState<number | null>(null)
  const panelSize = dragSize ?? (right ? filePanelWidth : filePanelHeight)

  const startResize = (e: React.MouseEvent): void => {
    e.preventDefault()
    const start = right ? e.clientX : e.clientY
    const startSize = panelSize
    const root = rootRef.current!
    const max = right ? root.clientWidth - 380 : root.clientHeight - 160
    const min = right ? PANEL_MIN.right : PANEL_MIN.bottom
    const collapseAt = min * 0.55
    let latest = startSize
    const onMove = (ev: MouseEvent): void => {
      const delta = start - (right ? ev.clientX : ev.clientY)
      latest = Math.round(Math.max(0, Math.min(max, startSize + delta)))
      setDragSize(latest)
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      if (latest < collapseAt) {
        updateTab(tab.id, { filesOpen: false })
      } else if (right) setFilePanelWidth(Math.max(min, latest))
      else setFilePanelHeight(Math.max(min, latest))
      setDragSize(null)
    }
    document.body.style.cursor = right ? 'col-resize' : 'row-resize'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const activePane = tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0]
  const sftpPane =
    activePane?.status === 'connected'
      ? activePane
      : (tab.panes.find((p) => p.status === 'connected') ?? activePane)
  const hostLabel = session?.host ?? tab.quickTarget?.host ?? ''

  return (
    <motion.div
      ref={rootRef}
      initial={false}
      animate={
        active
          ? { opacity: 1, visibility: 'visible' }
          : { opacity: 0, transitionEnd: { visibility: 'hidden' } }
      }
      transition={{ duration: 0.16 }}
      className={clsx('absolute inset-0 flex pr-2 pb-2', right ? 'flex-row' : 'flex-col')}
    >
      <div
        className="surface relative flex min-h-[120px] min-w-[240px] flex-1 flex-col overflow-clip"
        style={{ background: termColors(settings.theme, settings.accent).background }}
      >
        {/* Optional environment color strip (e.g. red for production servers). */}
        {tab.color && (
          <div
            style={{ background: tab.color }}
            className="h-[2px] w-full shrink-0 opacity-90"
          />
        )}

        {broadcast && active && (
          <div className="flex h-7 shrink-0 items-center gap-2 border-b border-warn/30 bg-warn/12 px-3 text-[11.5px] text-warn">
            <Radio size={12} className="animate-pulse" />
            <span>同步输入已开启：按键将同时发送到所有已连接终端</span>
            <button
              onClick={() => setBroadcast(false)}
              className="ml-auto cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium hover:bg-warn/20"
            >
              关闭
            </button>
          </div>
        )}

        {tab.kind === 'ssh' && sftpPane && (
          <ServerMonitor
            paneId={sftpPane.id}
            active={active}
            connected={sftpPane.status === 'connected'}
          />
        )}

        <div
          className={clsx(
            'relative flex min-h-0 flex-1',
            tab.splitDir === 'col' ? 'flex-col divide-y divide-line' : 'flex-row divide-x divide-line'
          )}
        >
          {tab.panes.map((pane, idx) => (
            <TerminalPaneView
              key={pane.id}
              tab={tab}
              pane={pane}
              paneIndex={idx}
              splitCount={tab.panes.length}
              tabActive={active}
              paneActive={pane.id === tab.activePaneId}
              session={session}
            />
          ))}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {tab.kind === 'ssh' && tab.filesOpen && sftpPane && (
          <motion.div
            key={settings.filePanelPosition}
            initial={right ? { width: 0, opacity: 0 } : { height: 0, opacity: 0 }}
            animate={right ? { width: panelSize + 8, opacity: 1 } : { height: panelSize + 8, opacity: 1 }}
            exit={right ? { width: 0, opacity: 0 } : { height: 0, opacity: 0 }}
            transition={dragSize !== null ? { duration: 0 } : spring}
            className="relative shrink-0 overflow-hidden"
          >
            <div
              onMouseDown={startResize}
              title={right ? '拖动调整宽度' : '拖动调整高度'}
              className={clsx(
                'group absolute z-10 flex items-center justify-center',
                right ? 'inset-y-0 left-0 w-2 cursor-col-resize' : 'inset-x-0 top-0 h-2 cursor-row-resize'
              )}
            >
              <div
                className={clsx(
                  'rounded-full bg-fg/10 transition-colors group-hover:bg-accent/70',
                  right ? 'h-10 w-[3px]' : 'h-[3px] w-10'
                )}
              />
            </div>
            <div
              style={
                right
                  ? { width: Math.max(PANEL_MIN.right, panelSize) }
                  : { height: Math.max(PANEL_MIN.bottom, panelSize) }
              }
              className={clsx('absolute', right ? 'inset-y-0 right-0' : 'inset-x-0 bottom-0')}
            >
              <FilePanel
                tab={tab}
                paneId={sftpPane.id}
                connected={sftpPane.status === 'connected'}
                remoteCwd={sftpPane.remoteCwd}
                host={hostLabel}
                stacked={right}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {tab.kind === 'ssh' && !tab.filesOpen && (
        <button
          title="显示文件面板"
          onClick={() => updateTab(tab.id, { filesOpen: true })}
          className={clsx(
            'group absolute z-10 flex cursor-pointer items-center justify-center bg-fg/[0.07] opacity-70 transition-all hover:bg-accent/20 hover:opacity-100',
            right
              ? 'top-1/2 right-0 h-16 w-1.5 -translate-y-1/2 rounded-l-md hover:w-6'
              : 'bottom-0 left-1/2 h-1.5 w-16 -translate-x-1/2 rounded-t-md hover:h-6'
          )}
        >
          <FolderOpen size={13} className="text-accent opacity-0 transition-opacity group-hover:opacity-100" />
        </button>
      )}
    </motion.div>
  )
}

function TerminalPaneView({
  tab,
  pane,
  paneIndex,
  splitCount,
  tabActive,
  paneActive,
  session
}: {
  tab: Tab
  pane: TabPane
  paneIndex: number
  splitCount: number
  tabActive: boolean
  paneActive: boolean
  session?: Session
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const webglRef = useRef<WebglAddon | null>(null)
  const fitRef = useRef<FitAddon | null>(null)

  const updateTab = useStore((s) => s.updateTab)
  const updatePane = useStore((s) => s.updatePane)
  const closePane = useStore((s) => s.closePane)
  const splitTab = useStore((s) => s.splitTab)
  const setActivePane = useStore((s) => s.setActivePane)
  const saveSession = useStore((s) => s.saveSession)
  const openDialog = useStore((s) => s.openDialog)
  const loadSessions = useStore((s) => s.loadSessions)
  const fontsVersion = useStore((s) => s.fontsVersion)
  const settings = useSettings()

  const focused = tabActive && paneActive
  const focusedRef = useRef(focused)
  useEffect(() => {
    focusedRef.current = focused
  }, [focused])

  const termTheme = useMemo(
    () => terminalTheme(settings.theme, settings.accent),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.theme, settings.accent, settings.customSchemes, settings.termForeground, settings.glassOpacity]
  )

  const canceledRef = useRef(false)
  const manualDisconnectRef = useRef(false)
  const mountedRef = useRef(true)
  const suppressCopyRef = useRef(false)
  const pendingStartupRef = useRef<string | null>(null)
  const startupTimerRef = useRef<number | undefined>(undefined)

  // Auto-reconnect countdown state
  const reconnectAttemptRef = useRef(0)
  const reconnectTimerRef = useRef<number | undefined>(undefined)
  const [reconnectState, setReconnectState] = useState<{ left: number; attempt: number } | null>(null)

  // Terminal search state
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchCase, setSearchCase] = useState(false)
  const [searchMatches, setSearchMatches] = useState<TermMatch[]>([])
  const [searchIndex, setSearchIndex] = useState(-1)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const cancelAutoReconnect = (): void => {
    clearInterval(reconnectTimerRef.current)
    reconnectTimerRef.current = undefined
    setReconnectState(null)
  }

  const selectMatch = (match: TermMatch | undefined): void => {
    const term = termRef.current
    if (!term || !match) return
    suppressCopyRef.current = true
    term.select(match.col, match.row, match.len)
    suppressCopyRef.current = false
    const targetTop = Math.max(0, match.row - Math.floor(term.rows / 3))
    term.scrollToLine(targetTop)
  }

  const runSearch = (query: string, caseSensitive: boolean, step = 0): void => {
    const term = termRef.current
    if (!term || !query) {
      setSearchMatches([])
      setSearchIndex(-1)
      term?.clearSelection()
      return
    }
    const matches = findTermMatches(term, query, caseSensitive)
    setSearchMatches(matches)
    if (!matches.length) {
      setSearchIndex(-1)
      term.clearSelection()
      return
    }
    const next =
      step === 0
        ? matches.length - 1
        : (searchIndex + step + matches.length) % matches.length
    setSearchIndex(next)
    selectMatch(matches[next])
  }

  const closeSearch = (): void => {
    setSearchOpen(false)
    termRef.current?.focus()
  }

  const openSearch = (): void => {
    const term = termRef.current
    setSearchOpen(true)
    const sel = term?.hasSelection() ? term.getSelection().trim() : ''
    if (sel && !sel.includes('\n')) setSearchQuery(sel)
    requestAnimationFrame(() => {
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    })
  }

  const exportLog = async (): Promise<void> => {
    const term = termRef.current
    if (!term) return
    const buf = term.buffer.active
    const lines: string[] = []
    for (let y = 0; y < buf.length; y++) {
      const line = buf.getLine(y)
      if (!line) continue
      const text = line.translateToString(true)
      if (line.isWrapped && lines.length) lines[lines.length - 1] += text
      else lines.push(text)
    }
    while (lines.length && !lines[lines.length - 1]) lines.pop()
    try {
      const saved = await window.api.term.exportLog(tab.title, lines.join('\n') + '\n')
      if (saved) toast(`终端输出已导出到 ${saved}`, 'success')
    } catch (err) {
      toast(`导出日志失败：${errorMessage(err)}`, 'error')
    }
  }

  const toggleRecording = async (): Promise<void> => {
    if (pane.recording) {
      await window.api.term.stopRecording(pane.id)
      updatePane(tab.id, pane.id, { recording: false })
      toast('已停止实时日志录制', 'info')
      return
    }
    try {
      const path = await window.api.term.startRecording(pane.id, tab.title)
      if (!path) return
      updatePane(tab.id, pane.id, { recording: true })
      toast(`开始实时录制日志：${path}`, 'success')
    } catch (err) {
      toast(`启动录制失败：${errorMessage(err)}`, 'error')
    }
  }

  const fireStartupCommand = (): void => {
    const cmd = pendingStartupRef.current
    if (!cmd) return
    pendingStartupRef.current = null
    clearTimeout(startupTimerRef.current)
    window.api.ssh.write(pane.id, `${cmd}\r`)
  }

  const connect = async (secret?: string, remember = false): Promise<void> => {
    const term = termRef.current
    const fit = fitRef.current
    if (!term || !fit) return
    cancelAutoReconnect()
    manualDisconnectRef.current = false

    if (tab.kind === 'local') {
      updatePane(tab.id, pane.id, { status: 'connecting', error: undefined })
      fit.fit()
      const res = await window.api.pty.spawn(pane.id, tab.shell?.id ?? '', term.cols, term.rows, tab.cwd)
      if (!mountedRef.current) return
      if (res.ok) {
        updatePane(tab.id, pane.id, { status: 'connected', cols: term.cols, rows: term.rows })
        if (focusedRef.current) term.focus()
      } else {
        updatePane(tab.id, pane.id, { status: 'error', error: res.error })
      }
      return
    }

    if (tab.quickTarget) {
      updatePane(tab.id, pane.id, { status: 'connecting', error: undefined })
      fit.fit()
      const res = await window.api.ssh.connectDirect(pane.id, tab.quickTarget, term.cols, term.rows, secret)
      if (!mountedRef.current) return
      if (res.ok) {
        reconnectAttemptRef.current = 0
        updatePane(tab.id, pane.id, { status: 'connected', cols: term.cols, rows: term.rows })
        if (remember && secret) {
          const saved = await saveSession({
            name: tab.quickTarget.host,
            group: '',
            host: tab.quickTarget.host,
            port: tab.quickTarget.port,
            username: tab.quickTarget.username,
            authType: tab.quickTarget.authType ?? 'password',
            privateKeyPath: tab.quickTarget.privateKeyPath,
            secret
          })
          updateTab(tab.id, { sessionId: saved.id, quickTarget: undefined, title: saved.name })
          toast(`已将 ${saved.name} 保存到会话列表`, 'success')
        }
        if (focusedRef.current) term.focus()
      } else {
        if (canceledRef.current) {
          canceledRef.current = false
          term.write('\x1b[2m—— 已取消连接 ——\x1b[0m\r\n')
          updatePane(tab.id, pane.id, { status: 'closed', error: '已取消' })
          return
        }
        updatePane(tab.id, pane.id, { status: res.needAuth ? 'auth' : 'error', error: res.error })
      }
      return
    }

    if (!session) {
      updatePane(tab.id, pane.id, { status: 'error', error: '会话不存在或已被删除' })
      return
    }
    updatePane(tab.id, pane.id, { status: 'connecting', error: undefined })
    fit.fit()
    const res = await window.api.ssh.connect(pane.id, session.id, term.cols, term.rows, secret)
    if (!mountedRef.current) return
    if (res.ok) {
      reconnectAttemptRef.current = 0
      updatePane(tab.id, pane.id, { status: 'connected', cols: term.cols, rows: term.rows })
      if (remember && secret) saveSession({ ...toSessionInput(session), secret })
      else loadSessions() // reflect updated lastConnectedAt
      if (session.startupCommand?.trim()) {
        pendingStartupRef.current = session.startupCommand.trim()
        startupTimerRef.current = window.setTimeout(fireStartupCommand, 700)
      }
      if (focusedRef.current) term.focus()
    } else {
      if (canceledRef.current) {
        canceledRef.current = false
        term.write('\x1b[2m—— 已取消连接 ——\x1b[0m\r\n')
        updatePane(tab.id, pane.id, { status: 'closed', error: '已取消' })
        return
      }
      updatePane(tab.id, pane.id, { status: res.needAuth ? 'auth' : 'error', error: res.error })
    }
  }

  /** Connects, or asks for the password first when none is stored. */
  function start(): void {
    if (tab.kind === 'ssh' && tab.quickTarget && (tab.quickTarget.authType ?? 'password') === 'password') {
      updatePane(tab.id, pane.id, { status: 'auth', error: undefined })
      return
    }
    if (tab.kind === 'ssh' && session?.authType === 'password' && !session.hasSecret) {
      updatePane(tab.id, pane.id, { status: 'auth', error: undefined })
    } else {
      connect()
    }
  }

  function disconnect(): void {
    cancelAutoReconnect()
    manualDisconnectRef.current = true
    if (pane.status === 'connecting') {
      canceledRef.current = true
      window.api.ssh.close(pane.id)
      return
    }
    window.api.ssh.close(pane.id)
    termRef.current?.write(
      `\r\n\x1b[2m—— ${tab.kind === 'local' ? '进程已结束' : '已断开连接'} ——\x1b[0m\r\n`
    )
    updatePane(tab.id, pane.id, { status: 'closed', error: undefined, recording: false })
  }

  function scheduleAutoReconnect(): void {
    const attempt = reconnectAttemptRef.current
    if (attempt >= RECONNECT_DELAYS.length) return
    const nextAttempt = attempt + 1
    reconnectAttemptRef.current = nextAttempt
    let left = RECONNECT_DELAYS[attempt]
    setReconnectState({ left, attempt: nextAttempt })
    reconnectTimerRef.current = window.setInterval(() => {
      left -= 1
      if (left <= 0) {
        cancelAutoReconnect()
        connect()
      } else {
        setReconnectState({ left, attempt: nextAttempt })
      }
    }, 1000)
  }

  useEffect(() => {
    mountedRef.current = true
    const s = useSettings.getState()
    const term = new Terminal({
      fontFamily: terminalFontFamily(s.fontFamily),
      fontSize: s.fontSize,
      lineHeight: s.lineHeight,
      cursorStyle: s.cursorStyle,
      cursorBlink: s.cursorBlink,
      scrollback: s.scrollback,
      allowTransparency: true,
      theme: terminalTheme(s.theme, s.accent)
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon((event, uri) => event.ctrlKey && window.open(uri)))
    const highlighter = new Highlighter(
      () => useSettings.getState().highlight,
      () => {
        const st = useSettings.getState()
        return themes[resolveThemeId(st.theme)].dark ? st.transparentAppBg : 'off'
      }
    )
    term.open(containerRef.current!)
    const stopClampingIme = clampCompositionView(containerRef.current!)
    setWebgl(term, webglRef, focusedRef.current && !termColors(s.theme, s.accent).background.startsWith('rgba'))
    fit.fit()
    termRef.current = term
    fitRef.current = fit

    // Parse OSC 7 (shell-reported current working directory) for SFTP follow mode.
    const osc7 = term.parser.registerOscHandler(7, (data) => {
      const m = data.match(/^file:\/\/[^/]*(\/.*)$/)
      if (m) {
        try {
          const decoded = decodeURIComponent(m[1])
          if (decoded.startsWith('/')) updatePane(tab.id, pane.id, { remoteCwd: decoded })
        } catch {
          // ignore malformed URI
        }
      }
      return true
    })

    const copy = (): void => {
      if (term.hasSelection()) navigator.clipboard.writeText(term.getSelection())
    }
    const pasteImage = async (): Promise<void> => {
      try {
        const path = await window.api.term.stageClipboardImage(pane.id)
        if (!path) return
        term.paste(quotePath(path))
        toast(tab.kind === 'ssh' ? `图片已上传到服务器：${path}` : '已粘贴图片路径', 'success')
      } catch (err) {
        toast(`粘贴图片失败：${errorMessage(err)}`, 'error')
      }
    }
    const paste = async (): Promise<void> => {
      if (await window.api.term.clipboardHasImageOnly()) return pasteImage()
      term.paste(await navigator.clipboard.readText())
    }
    const onPaste = (e: ClipboardEvent): void => {
      const data = e.clipboardData
      if (!data || data.types.includes('text/plain')) return
      if (![...data.items].some((item) => item.type.startsWith('image/'))) return
      e.preventDefault()
      e.stopPropagation()
      pasteImage()
    }
    const onDragOver = (e: DragEvent): void => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
    const onDrop = async (e: DragEvent): Promise<void> => {
      const files = [...(e.dataTransfer?.files ?? [])]
      if (!files.length) return
      e.preventDefault()
      const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean)
      try {
        const staged = await window.api.term.stageFiles(pane.id, paths)
        term.paste(staged.map(quotePath).join(' '))
        term.focus()
        if (tab.kind === 'ssh') toast(`已上传 ${staged.length} 个文件到服务器 /tmp`, 'success')
      } catch (err) {
        toast(`处理拖入的文件失败：${errorMessage(err)}`, 'error')
      }
    }

    const mac = window.electron.process.platform === 'darwin'
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      if (mac && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.code === 'KeyF') {
        e.preventDefault()
        openSearch()
        return false
      }
      if (!e.ctrlKey || e.altKey || e.metaKey) return true
      if (e.shiftKey && e.code === 'KeyF') {
        e.preventDefault()
        openSearch()
        return false
      }
      if (e.shiftKey && e.code === 'KeyD') {
        e.preventDefault()
        splitTab(tab.id, 'row')
        return false
      }
      if (e.shiftKey && e.code === 'KeyC') {
        e.preventDefault()
        copy()
        return false
      }
      if (!e.shiftKey && e.code === 'KeyC' && !mac && term.hasSelection()) {
        e.preventDefault()
        copy()
        term.clearSelection()
        return false
      }
      if (e.code === 'KeyV' && (e.shiftKey || !mac)) {
        e.preventDefault()
        paste()
        return false
      }
      return true
    })
    term.onSelectionChange(() => {
      if (!suppressCopyRef.current && useSettings.getState().copyOnSelect) copy()
    })

    const onContextMenu = (e: MouseEvent): void => {
      e.preventDefault()
      setActivePane(tab.id, pane.id)
      if (term.modes.mouseTrackingMode !== 'none' && !e.shiftKey) return
      if (useSettings.getState().rightClickPaste) {
        if (term.hasSelection()) {
          copy()
          term.clearSelection()
        } else paste()
        return
      }
      const curTab = useStore.getState().tabs.find((t) => t.id === tab.id)
      const curPane = curTab?.panes.find((p) => p.id === pane.id)
      const filesOpen = curTab?.filesOpen
      const items: MenuEntry[] = [
        { label: '复制', icon: Copy, hint: 'Ctrl+Shift+C', disabled: !term.hasSelection(), onClick: copy },
        { label: '粘贴', icon: ClipboardPaste, hint: 'Ctrl+Shift+V', onClick: paste },
        { label: '查找', icon: Search, hint: mac ? '⌘F' : 'Ctrl+Shift+F', onClick: openSearch },
        { label: '全选', icon: TextSelect, onClick: () => term.selectAll() },
        { label: '清屏', icon: Eraser, onClick: () => term.clear() },
        'sep',
        { label: '左右分屏', icon: Columns2, hint: 'Ctrl+Shift+D', onClick: () => splitTab(tab.id, 'row') },
        { label: '上下分屏', icon: Rows2, onClick: () => splitTab(tab.id, 'col') },
        ...((curTab?.panes.length ?? 1) > 1
          ? [{ label: '关闭此窗格', icon: X, danger: true, onClick: () => closePane(tab.id, pane.id) }]
          : []),
        'sep',
        { label: '导出终端输出…', icon: FileDown, onClick: () => void exportLog() },
        {
          label: curPane?.recording ? '停止日志录制' : '开始实时日志录制…',
          icon: Circle,
          onClick: () => void toggleRecording()
        }
      ]
      if (tab.quickTarget) {
        items.push('sep', {
          label: '保存为会话…',
          icon: BookmarkPlus,
          onClick: () =>
            openDialog(undefined, {
              name: tab.quickTarget!.host,
              host: tab.quickTarget!.host,
              port: tab.quickTarget!.port,
              username: tab.quickTarget!.username,
              authType: tab.quickTarget!.authType ?? 'password'
            })
        })
      }
      if (tab.kind === 'ssh') {
        items.push('sep', {
          label: filesOpen ? '隐藏文件面板' : '显示文件面板',
          icon: FolderOpen,
          onClick: () => updateTab(tab.id, { filesOpen: !filesOpen })
        })
      }
      useStore.setState({ menu: { x: e.clientX, y: e.clientY, items } })
    }
    containerRef.current!.addEventListener('contextmenu', onContextMenu)
    containerRef.current!.addEventListener('paste', onPaste, true)
    containerRef.current!.addEventListener('dragover', onDragOver)
    containerRef.current!.addEventListener('drop', onDrop)

    let lastLatencyReport = 0
    const predictor =
      tab.kind === 'ssh'
        ? new EchoPredictor(
            {
              write: (data) => term.write(data),
              cursorAtLineEnd: () => {
                const b = term.buffer.active
                const line = b.getLine(b.baseY + b.cursorY)
                return !line || line.translateToString(true, b.cursorX).length === 0
              },
              altScreen: () => term.buffer.active.type === 'alternate',
              lineBeforeCursor: () => {
                const b = term.buffer.active
                return b.getLine(b.baseY + b.cursorY)?.translateToString(true, 0, b.cursorX) ?? ''
              }
            },
            () => useSettings.getState().predictiveEcho,
            (ms) => {
              if (performance.now() - lastLatencyReport < 1000) return
              lastLatencyReport = performance.now()
              updatePane(tab.id, pane.id, { latency: Math.round(ms) })
            }
          )
        : null

    term.onData((data) => {
      predictor?.onInput(data)
      if (useStore.getState().broadcast) {
        for (const id of getConnectedPaneIds()) window.api.ssh.write(id, data)
      } else {
        window.api.ssh.write(pane.id, data)
      }
    })
    term.onResize(({ cols, rows }) => {
      window.api.ssh.resize(pane.id, cols, rows)
      updatePane(tab.id, pane.id, { cols, rows })
    })

    const unsubscribe = subscribeTerminal(
      pane.id,
      (data) => {
        if (pendingStartupRef.current) {
          // Run startup command shortly after first server prompt output arrives.
          clearTimeout(startupTimerRef.current)
          startupTimerRef.current = window.setTimeout(fireStartupCommand, 180)
        }
        if (!predictor) return term.write(highlighter.process(data))
        let out = ''
        for (const seg of predictor.onOutput(data)) {
          const colored = highlighter.process(seg.text)
          if (!seg.swallow) out += colored
        }
        if (out) term.write(out)
      },
      (reason) => {
        term.write(`\r\n\x1b[2m—— ${tab.kind === 'local' ? '进程已退出' : '连接已断开'} ——\x1b[0m\r\n`)
        updatePane(tab.id, pane.id, { status: 'closed', error: reason, recording: false })
        const latestSession = useStore.getState().sessions.find((x) => x.id === tab.sessionId)
        if (tab.kind === 'ssh' && latestSession?.autoReconnect && !manualDisconnectRef.current) {
          scheduleAutoReconnect()
        }
      }
    )

    let fitTimer: number | undefined
    const observer = new ResizeObserver(() => {
      clearTimeout(fitTimer)
      fitTimer = window.setTimeout(() => {
        if (!containerRef.current?.clientWidth) return
        const buffer = term.buffer.active
        const atBottom = buffer.viewportY >= buffer.baseY
        fit.fit()
        if (atBottom) term.scrollToBottom()
      }, 120)
    })
    observer.observe(containerRef.current!)

    start()

    const container = containerRef.current!
    return () => {
      mountedRef.current = false
      cancelAutoReconnect()
      clearTimeout(startupTimerRef.current)
      clearTimeout(fitTimer)
      osc7.dispose()
      observer.disconnect()
      stopClampingIme()
      container.removeEventListener('contextmenu', onContextMenu)
      container.removeEventListener('paste', onPaste, true)
      container.removeEventListener('dragover', onDragOver)
      container.removeEventListener('drop', onDrop)
      unsubscribe()
      window.api.ssh.close(pane.id)
      window.api.edit.release(pane.id)
      webglRef.current?.dispose()
      webglRef.current = null
      term.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.id])

  // Only the single focused pane across the app holds a WebGL context.
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    setWebgl(term, webglRef, focused && !termColors(settings.theme, settings.accent).background.startsWith('rgba'))
  }, [focused, settings.theme, settings.accent, settings.glassOpacity])

  // Live-apply appearance settings.
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options.theme = termTheme
    term.options.fontFamily = 'monospace'
    term.options.fontFamily = terminalFontFamily(settings.fontFamily)
    term.options.fontSize = settings.fontSize
    term.options.lineHeight = settings.lineHeight
    term.options.cursorStyle = settings.cursorStyle
    term.options.cursorBlink = settings.cursorBlink
    term.options.scrollback = settings.scrollback
    if (focusedRef.current) fitRef.current?.fit()
  }, [
    termTheme,
    fontsVersion,
    settings.fontFamily,
    settings.fontSize,
    settings.lineHeight,
    settings.cursorStyle,
    settings.cursorBlink,
    settings.scrollback
  ])

  useEffect(() => {
    if (!searchOpen) return
    runSearch(searchQuery, searchCase, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen, searchQuery, searchCase])

  useEffect(() => {
    if (settings.theme !== 'system') return
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (): void => {
      if (termRef.current) termRef.current.options.theme = terminalTheme('system', settings.accent)
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [settings.theme, settings.accent])

  const tabRequest = useStore((s) => s.tabRequest)
  useEffect(() => {
    if (!tabRequest?.ids.includes(tab.id)) return
    queueMicrotask(() => {
      if (tabRequest.action === 'reconnect') start()
      else disconnect()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabRequest])

  const paneAction = useStore((s) => s.paneAction)
  useEffect(() => {
    if (!paneAction || paneAction.paneId !== pane.id) return
    queueMicrotask(() => {
      if (paneAction.action === 'export-log') void exportLog()
      else if (paneAction.action === 'toggle-record') void toggleRecording()
      else if (paneAction.action === 'search') openSearch()
      else if (paneAction.action === 'clear') termRef.current?.clear()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneAction])

  useEffect(() => {
    if (!focused) return
    requestAnimationFrame(() => {
      fitRef.current?.fit()
      if (pane.status === 'connected' || pane.status === 'closed') termRef.current?.focus()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused])

  return (
    <div
      onMouseDown={() => !paneActive && setActivePane(tab.id, pane.id)}
      className={clsx(
        'relative min-h-0 min-w-0 flex-1',
        splitCount > 1 && paneActive && 'ring-1 ring-inset ring-accent/45'
      )}
    >
      {/* Subtle floating pane controls when split into multiple panes. */}
      {splitCount > 1 && (
        <div className="absolute top-1.5 right-2 z-10 flex items-center gap-1 rounded-md border border-line/70 bg-card/85 px-1.5 py-0.5 text-[10.5px] text-dim backdrop-blur">
          <span className={clsx(paneActive && 'font-medium text-accent')}>#{paneIndex + 1}</span>
          <button
            title="关闭此窗格"
            onClick={(e) => {
              e.stopPropagation()
              closePane(tab.id, pane.id)
            }}
            className="grid h-4 w-4 cursor-pointer place-items-center rounded hover:bg-fg/10 hover:text-fg"
          >
            <X size={10} />
          </button>
        </div>
      )}

      {/* Padding lives on the wrapper so FitAddon measures accurately. */}
      <div className="absolute inset-0 py-2.5 pl-3.5">
        <div ref={containerRef} className="h-full w-full" />
      </div>

      <AnimatePresence>
        {searchOpen && (
          <motion.div
            key="search"
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            className="absolute top-2.5 right-3 z-20 flex items-center gap-1 rounded-xl border border-line bg-card/95 p-1.5 shadow-xl backdrop-blur"
          >
            <Search size={13} className="ml-1.5 shrink-0 text-dim" />
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  closeSearch()
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  runSearch(searchQuery, searchCase, e.shiftKey ? -1 : 1)
                }
              }}
              placeholder="查找终端输出…"
              className="w-44 bg-transparent px-1.5 text-xs text-fg outline-none placeholder:text-dim/60"
            />
            {searchQuery && (
              <span className="px-1 text-[11px] text-dim tabular-nums">
                {searchMatches.length ? `${searchIndex + 1}/${searchMatches.length}` : '无结果'}
              </span>
            )}
            <button
              title="区分大小写"
              onClick={() => setSearchCase((v) => !v)}
              className={clsx(
                'grid h-6 w-6 cursor-pointer place-items-center rounded-md font-mono text-[11px] transition-colors',
                searchCase ? 'bg-accent/18 text-accent' : 'text-dim hover:bg-fg/10 hover:text-fg'
              )}
            >
              Aa
            </button>
            <button
              title="上一个 (Shift+Enter)"
              disabled={!searchMatches.length}
              onClick={() => runSearch(searchQuery, searchCase, -1)}
              className="icon-btn h-6 w-6 disabled:opacity-30"
            >
              <ChevronUp size={13} />
            </button>
            <button
              title="下一个 (Enter)"
              disabled={!searchMatches.length}
              onClick={() => runSearch(searchQuery, searchCase, 1)}
              className="icon-btn h-6 w-6 disabled:opacity-30"
            >
              <ChevronDown size={13} />
            </button>
            <button title="关闭 (Esc)" onClick={closeSearch} className="icon-btn h-6 w-6">
              <X size={13} />
            </button>
          </motion.div>
        )}

        {pane.status === 'connecting' && (
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            className="absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-card/95 px-3.5 py-1.5 text-xs text-dim shadow-lg backdrop-blur"
          >
            <Loader2 size={13} className="animate-spin text-accent" />
            {tab.kind === 'local'
              ? '正在启动…'
              : session?.jumpSessionId
                ? '正在通过跳板机连接…'
                : '正在连接…'}
          </motion.div>
        )}

        {pane.status === 'closed' && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={spring}
            className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-full border border-line bg-card/95 py-1 pr-1 pl-4 text-xs text-dim shadow-xl backdrop-blur"
          >
            {reconnectState !== null ? (
              <>
                <span>
                  连接已断开，{reconnectState.left}s 后自动重连 ({reconnectState.attempt}/{RECONNECT_DELAYS.length})
                </span>
                <button
                  onClick={cancelAutoReconnect}
                  className="btn btn-ghost h-7 rounded-full px-3 text-xs"
                >
                  取消
                </button>
              </>
            ) : (
              <>
                <span>
                  {tab.kind === 'local' ? '进程已退出' : '连接已断开'}
                  {pane.error ? `：${pane.error}` : ''}
                </span>
              </>
            )}
            <button onClick={() => connect()} className="btn btn-primary h-7 rounded-full px-3 text-xs">
              <RotateCw size={12} />
              {tab.kind === 'local' ? '重新启动' : '重新连接'}
            </button>
          </motion.div>
        )}

        {pane.status === 'auth' && (session || tab.quickTarget) && (
          <AuthOverlay
            key="auth"
            target={session ?? tab.quickTarget!}
            isQuick={!session}
            error={pane.error}
            onSubmit={connect}
            onCancel={() => closePane(tab.id, pane.id)}
          />
        )}

        {pane.status === 'error' && (
          <Overlay key="error">
            <div className="mb-4 grid h-10 w-10 place-items-center rounded-xl bg-err/10 text-err">
              <AlertTriangle size={19} />
            </div>
            <h3 className="text-[15px] font-medium">{tab.kind === 'local' ? '启动失败' : '连接失败'}</h3>
            <p className="mt-1.5 text-[13px] break-all text-dim">{pane.error}</p>
            <div className="mt-6 flex gap-2">
              <button onClick={() => closePane(tab.id, pane.id)} className="btn btn-ghost flex-1">
                关闭
              </button>
              {session && (
                <button onClick={() => openDialog(session)} className="btn btn-ghost flex-1">
                  编辑会话
                </button>
              )}
              <button onClick={() => connect()} className="btn btn-primary flex-1">
                重试
              </button>
            </div>
          </Overlay>
        )}
      </AnimatePresence>
    </div>
  )
}

function setWebgl(term: Terminal, ref: React.RefObject<WebglAddon | null>, enabled: boolean): void {
  if (!enabled) {
    ref.current?.dispose()
    ref.current = null
    return
  }
  if (ref.current) return
  try {
    const webgl = new WebglAddon()
    webgl.onContextLoss(() => {
      webgl.dispose()
      if (ref.current === webgl) ref.current = null
    })
    term.loadAddon(webgl)
    ref.current = webgl
  } catch {
    // No WebGL: the DOM renderer stays in place.
  }
}

function quotePath(path: string): string {
  if (!/[\s'"&()]/.test(path)) return path
  return /^[a-z]:\\/i.test(path) ? `"${path}"` : `'${path.replace(/'/g, "'\\''")}'`
}

function clampCompositionView(container: HTMLElement): () => void {
  const view = container.querySelector<HTMLElement>('.composition-view')
  if (!view) return () => {}
  const clamp = (): void => {
    if (!view.classList.contains('active')) return
    const max = container.clientWidth - view.offsetWidth
    const left = view.offsetLeft
    if (left > max) view.style.left = `${Math.max(0, max)}px`
  }
  const observer = new MutationObserver(clamp)
  observer.observe(view, {
    attributes: true,
    attributeFilter: ['style', 'class'],
    childList: true,
    characterData: true,
    subtree: true
  })
  return () => observer.disconnect()
}

function Overlay({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="absolute inset-0 z-10 grid place-items-center bg-term/75 backdrop-blur-[3px]"
    >
      <motion.div
        initial={{ scale: 0.95, y: 10 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.95, y: 10 }}
        transition={spring}
        className="w-[380px] rounded-2xl border border-line bg-card/95 p-6 shadow-2xl backdrop-blur-xl"
      >
        {children}
      </motion.div>
    </motion.div>
  )
}

function AuthOverlay({
  target,
  isQuick,
  error,
  onSubmit,
  onCancel
}: {
  target: Session | QuickConnectTarget
  isQuick: boolean
  error?: string
  onSubmit: (secret: string, remember: boolean) => void
  onCancel: () => void
}): React.JSX.Element {
  const [value, setValue] = useState('')
  const [remember, setRemember] = useState(!isQuick)
  const isKey = target.authType === 'key'
  const noun = isKey ? '密码短语' : '密码'

  return (
    <Overlay>
      <div className="mb-4 grid h-10 w-10 place-items-center rounded-xl bg-accent/12 text-accent">
        <KeyRound size={19} />
      </div>
      <h3 className="text-[15px] font-medium">{isKey ? '输入私钥密码短语' : '输入密码'}</h3>
      <p className="mt-1 font-mono text-[12px] text-dim">
        {target.username}@{target.host}:{target.port}
      </p>
      <AnimatePresence>
        {error && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto', x: [0, -6, 6, -3, 0] }}
            className="mt-3 text-[12.5px] text-err"
          >
            {error}
          </motion.p>
        )}
      </AnimatePresence>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit(value, remember)
        }}
        className="mt-5"
      >
        <input
          type="password"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={noun}
          className="input"
        />
        <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-dim">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="accent-[var(--c-accent)]"
          />
          {isQuick ? '同时保存为会话并加密记住密码' : `记住${noun}（使用系统加密保存）`}
        </label>
        <div className="mt-6 flex gap-2">
          <button type="button" onClick={onCancel} className="btn btn-ghost flex-1">
            取消
          </button>
          <button type="submit" className="btn btn-primary flex-1">
            连接
          </button>
        </div>
      </form>
    </Overlay>
  )
}
