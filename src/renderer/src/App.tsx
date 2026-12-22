import { useEffect, useRef } from 'react'
import { MotionConfig } from 'framer-motion'
import { confirmDialog, restoreOpenTabs, saveOpenTabs, toast, useStore } from './store'
import { useSettings } from './settings'
import { applyTheme, resolveThemeId } from './theme'
import { loadCustomFonts } from './fonts'
import { TitleBar } from './components/TitleBar'
import { Sidebar } from './components/Sidebar'
import { Welcome } from './components/Welcome'
import { TerminalView } from './components/TerminalView'
import { SessionDialog } from './components/SessionDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { StatusBar } from './components/StatusBar'
import { Overlays } from './components/Overlays'
import { TransferPopover } from './components/TransferPopover'
import { CommandPalette } from './components/CommandPalette'
import { SnippetsDrawer } from './components/SnippetsDrawer'
import { TunnelDialog } from './components/TunnelDialog'

function useTheme(): void {
  const theme = useSettings((s) => s.theme)
  const accent = useSettings((s) => s.accent)
  const schemes = useSettings((s) => s.customSchemes)
  const glassOpacity = useSettings((s) => s.glassOpacity)
  const firstPaint = useRef(true)

  useEffect(() => {
    const apply = (): void =>
      applyTheme(
        resolveThemeId(theme),
        accent,
        !firstPaint.current && useSettings.getState().animations,
        glassOpacity
      )
    apply()
    firstPaint.current = false
    if (theme !== 'system') return
    const media = window.matchMedia('(prefers-color-scheme: light)')
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme, accent, schemes, glassOpacity])
}

function App(): React.JSX.Element {
  const loadSessions = useStore((s) => s.loadSessions)
  const tabs = useStore((s) => s.tabs)
  const activeTabId = useStore((s) => s.activeTabId)
  const upsertTransfer = useStore((s) => s.upsertTransfer)
  const setTabTunnels = useStore((s) => s.setTabTunnels)
  const animations = useSettings((s) => s.animations)

  useTheme()

  useEffect(() => {
    loadCustomFonts()
    let cancelled = false
    let unsubscribe: (() => void) | undefined
    Promise.all([
      loadSessions(),
      window.api.pty.shells().then((localShells) => useStore.setState({ localShells }))
    ]).then(() => {
      if (cancelled) return
      if (useSettings.getState().restoreTabs) restoreOpenTabs()
      // Start recording only after restoring, so the empty startup state can't overwrite the list.
      saveOpenTabs()
      unsubscribe = useStore.subscribe((s, prev) => {
        if (s.tabs !== prev.tabs || s.activeTabId !== prev.activeTabId) saveOpenTabs()
      })
    })
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [loadSessions])

  useEffect(() => {
    // Serialize host-key verification prompts so simultaneous connects don't clobber each other.
    let queue = Promise.resolve()
    const acceptedInSession = new Set<string>()
    return window.api.ssh.onVerifyHost((prompt) => {
      queue = queue.then(async () => {
        const hostLabel = prompt.port === 22 ? prompt.host : `${prompt.host}:${prompt.port}`
        const trustKey = `${hostLabel}\n${prompt.fingerprint}`
        if (acceptedInSession.has(trustKey)) {
          window.api.ssh.replyVerifyHost(prompt.id, true)
          return
        }
        const changed = !!prompt.previousFingerprint
        const ok = await confirmDialog({
          title: changed ? '警告：主机密钥已变更' : '首次连接，确认主机指纹',
          message: changed
            ? `服务器 ${hostLabel} 的主机密钥与此前保存的记录不一致，可能存在中间人攻击或服务器已重装系统。\n\n原指纹：${prompt.previousFingerprint}\n新指纹（${prompt.keyType}）：${prompt.fingerprint}\n\n确认信任并更新记录吗？`
            : `无法验证主机 ${hostLabel} 的真实性。\n\n密钥类型：${prompt.keyType}\n指纹：${prompt.fingerprint}\n\n确认信任并继续连接吗？`,
          okText: changed ? '仍然信任并更新' : '信任并连接',
          danger: changed
        })
        if (ok) acceptedInSession.add(trustKey)
        window.api.ssh.replyVerifyHost(prompt.id, ok)
      })
    })
  }, [])

  useEffect(() => window.api.transfer.onUpdate(upsertTransfer), [upsertTransfer])
  useEffect(() => window.api.tunnels.onUpdate(setTabTunnels), [setTabTunnels])

  useEffect(() => {
    window.api.edit.getEditor().then((editor) => useStore.setState({ editor }))
    return window.api.edit.onSynced(({ tabId, remotePath, ok, error }) => {
      const name = remotePath.slice(remotePath.lastIndexOf('/') + 1)
      if (!ok) return toast(`${name} 上传失败：${error}`, 'error')
      toast(`已保存到服务器：${name}`, 'success')
      const dir = remotePath.slice(0, remotePath.lastIndexOf('/')) || '/'
      useStore.setState({ remoteChanged: { tabId, dir, at: Date.now() } })
    })
  }, [])

  useEffect(() => {
    window.api.update.status().then((update) => useStore.setState({ update }))
    const off = window.api.update.onStatus((update) => {
      const prev = useStore.getState().update
      useStore.setState({ update })
      if (update.state === prev.state) return
      if (update.state === 'ready') toast(`新版本 v${update.version} 已下载，重启即可完成更新`, 'success')
      if (update.state === 'available') toast(`发现新版本 v${update.version}`, 'info')
    })
    const autoCheck = (): void => {
      if (useSettings.getState().autoUpdate) window.api.update.check()
    }
    const first = setTimeout(autoCheck, 8000)
    const timer = setInterval(autoCheck, 6 * 60 * 60 * 1000)
    return () => {
      off()
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    // Capture phase so the shortcut works even while the terminal has focus.
    const mac = window.electron.process.platform === 'darwin'
    const onKey = (e: KeyboardEvent): void => {
      // Cmd on macOS, Ctrl elsewhere.
      const mod = mac ? e.metaKey : e.ctrlKey
      if (mod && !e.shiftKey && !e.altKey && e.key === ',') {
        e.preventDefault()
        e.stopPropagation()
        useSettings.getState().setSettingsOpen(true)
      } else if (
        (mod && !e.shiftKey && !e.altKey && e.code === 'KeyK') ||
        (mod && e.shiftKey && !e.altKey && e.code === 'KeyP')
      ) {
        e.preventDefault()
        e.stopPropagation()
        const st = useStore.getState()
        st.setCommandPaletteOpen(!st.commandPaletteOpen)
      } else if (mod && e.shiftKey && !e.altKey && e.code === 'KeyT') {
        e.preventDefault()
        e.stopPropagation()
        useStore.getState().openLocalTab()
      } else if (
        // Cmd+W on macOS, Ctrl+Shift+W elsewhere (leave plain Ctrl+W to bash/vim backward-kill-word).
        !e.altKey &&
        e.code === 'KeyW' &&
        ((mac && e.metaKey && !e.ctrlKey && !e.shiftKey) || (!mac && e.ctrlKey && e.shiftKey && !e.metaKey))
      ) {
        const { activeTabId, closeTab } = useStore.getState()
        if (!activeTabId) return
        e.preventDefault()
        e.stopPropagation()
        closeTab(activeTabId)
      } else if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') {
        const { tabs, activeTabId, setActiveTab } = useStore.getState()
        if (tabs.length < 2) return
        e.preventDefault()
        e.stopPropagation()
        const idx = tabs.findIndex((t) => t.id === activeTabId)
        const next = (idx + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length
        setActiveTab(tabs[next].id)
      } else if (
        // Cmd+1..9 on macOS, Alt+1..9 on Windows/Linux to jump between tabs.
        !e.shiftKey &&
        /^Digit[1-9]$/.test(e.code) &&
        ((mac && e.metaKey && !e.ctrlKey && !e.altKey) || (!mac && e.altKey && !e.ctrlKey && !e.metaKey))
      ) {
        const { tabs, setActiveTab } = useStore.getState()
        const idx = Number(e.code.slice(5)) - 1
        if (!tabs[idx]) return
        e.preventDefault()
        e.stopPropagation()
        setActiveTab(tabs[idx].id)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return (
    <MotionConfig reducedMotion={animations ? 'never' : 'always'}>
      <div className="flex h-full flex-col bg-app text-fg">
        <TitleBar />
        <div className="flex min-h-0 flex-1">
          <Sidebar />
          <main className="relative min-w-0 flex-1">
            {tabs.length === 0 && <Welcome />}
            {tabs.map((tab) => (
              <TerminalView key={tab.id} tab={tab} active={tab.id === activeTabId} />
            ))}
          </main>
        </div>
        <StatusBar />
        <TransferPopover />
        <SnippetsDrawer />
        <TunnelDialog />
        <CommandPalette />
        <SessionDialog />
        <SettingsDialog />
        <Overlays />
      </div>
    </MotionConfig>
  )
}

export default App
