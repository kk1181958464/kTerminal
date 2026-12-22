import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { Network, Play, Plus, Square, Trash2, X } from 'lucide-react'
import type { ForwardType, PortForwardRule } from '../../../shared/types'
import { errorMessage, toast, toSessionInput, useStore } from '../store'

const typeLabels: Record<ForwardType, string> = {
  local: '本地转发 (-L)',
  remote: '远程转发 (-R)',
  dynamic: 'SOCKS5 代理 (-D)'
}

function describeRule(r: PortForwardRule): string {
  if (r.type === 'dynamic') return `SOCKS5 ${r.bindHost || '127.0.0.1'}:${r.bindPort}`
  if (r.type === 'remote') return `远程 ${r.bindHost || '127.0.0.1'}:${r.bindPort} → 本地 ${r.targetHost}:${r.targetPort}`
  return `本地 ${r.bindHost || '127.0.0.1'}:${r.bindPort} → 远程 ${r.targetHost}:${r.targetPort}`
}

export function TunnelDialog(): React.JSX.Element {
  const open = useStore((s) => s.tunnelsOpen)
  const setOpen = useStore((s) => s.setTunnelsOpen)
  const activeTab = useStore((s) => s.tabs.find((t) => t.id === s.activeTabId))
  const session = useStore((s) => s.sessions.find((x) => x.id === activeTab?.sessionId))
  const saveSession = useStore((s) => s.saveSession)
  const tunnelsByTab = useStore((s) => s.tunnelsByTab)
  const setTabTunnels = useStore((s) => s.setTabTunnels)

  const paneId = activeTab?.activePaneId ?? activeTab?.id ?? ''
  const activeTunnels = paneId ? (tunnelsByTab[paneId] ?? []) : []
  const savedRules = session?.portForwards ?? []

  const [type, setType] = useState<ForwardType>('local')
  const [name, setName] = useState('')
  const [bindHost, setBindHost] = useState('127.0.0.1')
  const [bindPort, setBindPort] = useState('')
  const [targetHost, setTargetHost] = useState('127.0.0.1')
  const [targetPort, setTargetPort] = useState('')
  const [saveToSession, setSaveToSession] = useState(true)
  const [autoStart, setAutoStart] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open || !paneId) return
    window.api.tunnels.list(paneId).then((list) => setTabTunnels(paneId, list))
  }, [open, paneId, setTabTunnels])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  const startRule = async (rule: PortForwardRule): Promise<void> => {
    if (!paneId) return
    try {
      await window.api.tunnels.start(paneId, rule)
      toast(`已启动转发：${rule.name || describeRule(rule)}`, 'success')
    } catch (err) {
      toast(`启动转发失败：${errorMessage(err)}`, 'error')
    }
  }

  const stopRule = async (ruleId: string): Promise<void> => {
    if (!paneId) return
    await window.api.tunnels.stop(paneId, ruleId)
  }

  const removeSavedRule = async (ruleId: string): Promise<void> => {
    if (!session) return
    await stopRule(ruleId)
    const next = (session.portForwards ?? []).filter((r) => r.id !== ruleId)
    await saveSession({ ...toSessionInput(session), portForwards: next })
  }

  const addAndStart = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const bPort = Number(bindPort)
    const tPort = Number(targetPort)
    if (!Number.isInteger(bPort) || bPort < 1 || bPort > 65535) return toast('监听端口无效 (1-65535)', 'error')
    if (type !== 'dynamic') {
      if (!targetHost.trim()) return toast('请填写目标主机', 'error')
      if (!Number.isInteger(tPort) || tPort < 1 || tPort > 65535) return toast('目标端口无效 (1-65535)', 'error')
    }
    const rule: PortForwardRule = {
      id: crypto.randomUUID(),
      name: name.trim() || undefined,
      type,
      bindHost: bindHost.trim() || '127.0.0.1',
      bindPort: bPort,
      targetHost: type === 'dynamic' ? undefined : targetHost.trim(),
      targetPort: type === 'dynamic' ? undefined : tPort,
      autoStart
    }
    setBusy(true)
    try {
      await window.api.tunnels.start(paneId, rule)
      if (session && saveToSession) {
        await saveSession({
          ...toSessionInput(session),
          portForwards: [...(session.portForwards ?? []), rule]
        })
      }
      setName('')
      setBindPort('')
      setTargetPort('')
      toast(`转发已启动：${describeRule(rule)}`, 'success')
    } catch (err) {
      toast(`启动失败：${errorMessage(err)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  // Merge active tunnels and saved session rules into one clean view.
  const activeMap = new Map(activeTunnels.map((t) => [t.id, t]))
  const allRules: { rule: PortForwardRule; saved: boolean }[] = [
    ...savedRules.map((rule) => ({ rule, saved: true })),
    ...activeTunnels
      .filter((t) => !savedRules.some((r) => r.id === t.id))
      .map((t) => ({ rule: t.rule, saved: false }))
  ]

  return (
    <AnimatePresence>
      {open && activeTab?.kind === 'ssh' && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: 'spring', stiffness: 440, damping: 36 }}
            className="flex max-h-[82vh] w-[min(600px,92vw)] flex-col overflow-hidden rounded-2xl border border-line bg-card/95 shadow-2xl backdrop-blur-xl"
          >
            <div className="flex items-center gap-3 border-b border-line px-5 py-4">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-accent/12 text-accent">
                <Network size={17} />
              </div>
              <div>
                <h2 className="text-[15px] font-medium">SSH 端口转发 · {activeTab.title}</h2>
                <p className="text-xs text-dim">
                  支持本地端口转发 (-L)、远程端口转发 (-R) 与动态 SOCKS5 代理 (-D)
                </p>
              </div>
              <button onClick={() => setOpen(false)} className="icon-btn ml-auto">
                <X size={16} />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-dim">
                  转发规则（{activeTunnels.length} 个运行中）
                </div>
                {allRules.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line py-6 text-center text-xs text-dim">
                    暂无端口转发规则，请在下方添加
                  </div>
                ) : (
                  allRules.map(({ rule, saved }) => {
                    const live = activeMap.get(rule.id)
                    return (
                      <div
                        key={rule.id}
                        className="flex items-center gap-3 rounded-xl border border-line bg-panel/45 px-3 py-2.5"
                      >
                        <span
                          className={clsx(
                            'h-2 w-2 shrink-0 rounded-full',
                            live?.status === 'active'
                              ? 'bg-ok shadow-[0_0_8px_var(--c-ok)]'
                              : live?.status === 'error'
                                ? 'bg-err'
                                : 'bg-dim/40'
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-[12.5px]">
                            <span className="truncate font-medium">
                              {rule.name || typeLabels[rule.type]}
                            </span>
                            <span className="rounded bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-dim">
                              {rule.type === 'local' ? '-L' : rule.type === 'remote' ? '-R' : '-D'}
                            </span>
                            {rule.autoStart && (
                              <span className="text-[10px] text-accent">自动启动</span>
                            )}
                            {live && live.connections > 0 && (
                              <span className="text-[10.5px] text-ok tabular-nums">
                                {live.connections} 连接
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-dim">
                            {describeRule(rule)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          {live ? (
                            <button
                              title="停止转发"
                              onClick={() => stopRule(rule.id)}
                              className="icon-btn text-err"
                            >
                              <Square size={12} />
                            </button>
                          ) : (
                            <button
                              title="启动转发"
                              onClick={() => startRule(rule)}
                              className="icon-btn text-ok"
                            >
                              <Play size={13} />
                            </button>
                          )}
                          {saved && (
                            <button
                              title="删除保存的规则"
                              onClick={() => removeSavedRule(rule.id)}
                              className="icon-btn text-dim hover:text-err"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>

              <form onSubmit={addAndStart} className="space-y-3 rounded-xl border border-line bg-panel/30 p-4">
                <div className="text-xs font-medium text-fg">新建并启动转发</div>
                <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-panel p-1">
                  {(['local', 'remote', 'dynamic'] as ForwardType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setType(t)}
                      className={clsx(
                        'h-7 cursor-pointer rounded-md text-xs transition-colors',
                        type === t ? 'bg-card font-medium text-fg shadow-sm' : 'text-dim hover:text-fg'
                      )}
                    >
                      {typeLabels[t]}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <span className="label">备注（可选）</span>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="如 MySQL"
                      className="input h-8 text-xs"
                    />
                  </div>
                  <div>
                    <span className="label">{type === 'remote' ? '远程监听地址' : '本地监听地址'}</span>
                    <input
                      value={bindHost}
                      onChange={(e) => setBindHost(e.target.value)}
                      placeholder="127.0.0.1"
                      className="input h-8 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <span className="label">{type === 'remote' ? '远程端口' : '本地端口'}</span>
                    <input
                      value={bindPort}
                      onChange={(e) => setBindPort(e.target.value.replace(/\D/g, ''))}
                      placeholder={type === 'dynamic' ? '1080' : '3307'}
                      className="input h-8 font-mono text-xs"
                    />
                  </div>
                </div>

                {type !== 'dynamic' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="label">{type === 'remote' ? '本地目标主机' : '远程目标主机'}</span>
                      <input
                        value={targetHost}
                        onChange={(e) => setTargetHost(e.target.value)}
                        placeholder="127.0.0.1"
                        className="input h-8 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <span className="label">{type === 'remote' ? '本地目标端口' : '远程目标端口'}</span>
                      <input
                        value={targetPort}
                        onChange={(e) => setTargetPort(e.target.value.replace(/\D/g, ''))}
                        placeholder="3306"
                        className="input h-8 font-mono text-xs"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-4 pt-1">
                  {session && (
                    <>
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-dim">
                        <input
                          type="checkbox"
                          checked={saveToSession}
                          onChange={(e) => setSaveToSession(e.target.checked)}
                          className="accent-[var(--c-accent)]"
                        />
                        保存到此会话
                      </label>
                      {saveToSession && (
                        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-dim">
                          <input
                            type="checkbox"
                            checked={autoStart}
                            onChange={(e) => setAutoStart(e.target.checked)}
                            className="accent-[var(--c-accent)]"
                          />
                          连接后自动启动
                        </label>
                      )}
                    </>
                  )}
                  <button
                    type="submit"
                    disabled={busy || activeTab.status !== 'connected'}
                    className="btn btn-primary ml-auto h-8 px-3 text-xs"
                  >
                    <Plus size={13} />
                    启动转发
                  </button>
                </div>
              </form>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
