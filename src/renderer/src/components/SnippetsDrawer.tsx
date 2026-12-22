import { useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, Code2, Pencil, Play, Plus, Radio, Search, Trash2 } from 'lucide-react'
import { sendCommandToTerminal, toast, useStore } from '../store'
import { useSettings } from '../settings'
import type { Snippet } from '../snippets'

/** Floating snippets drawer anchored above the status bar. */
export function SnippetsDrawer(): React.JSX.Element {
  const open = useStore((s) => s.snippetsOpen)
  const setOpen = useStore((s) => s.setSnippetsOpen)
  const snippets = useSettings((s) => s.snippets)
  const setSettings = useSettings((s) => s.set)
  const ref = useRef<HTMLDivElement>(null)

  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<string>('全部')
  const [editing, setEditing] = useState<Snippet | null>(null)
  const [draft, setDraft] = useState({ name: '', group: '', command: '', sendEnter: true })
  const [formOpen, setFormOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement
      if (ref.current?.contains(target) || target.closest('[data-snippets-toggle]')) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (formOpen) setFormOpen(false)
        else setOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, formOpen, setOpen])

  const groups = useMemo(() => {
    const set = new Set<string>()
    for (const s of snippets) set.add(s.group || '默认')
    return ['全部', ...set]
  }, [snippets])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return snippets.filter((s) => {
      if (group !== '全部' && (s.group || '默认') !== group) return false
      if (!q) return true
      return `${s.name} ${s.group} ${s.command}`.toLowerCase().includes(q)
    })
  }, [snippets, query, group])

  const startNew = (): void => {
    setEditing(null)
    setDraft({ name: '', group: group === '全部' ? '常用' : group, command: '', sendEnter: true })
    setFormOpen(true)
  }

  const startEdit = (sn: Snippet): void => {
    setEditing(sn)
    setDraft({ name: sn.name, group: sn.group, command: sn.command, sendEnter: sn.sendEnter })
    setFormOpen(true)
  }

  const saveDraft = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!draft.name.trim() || !draft.command.trim()) return
    const item: Snippet = {
      id: editing?.id ?? crypto.randomUUID(),
      name: draft.name.trim(),
      group: draft.group.trim() || '常用',
      command: draft.command.trim(),
      sendEnter: draft.sendEnter
    }
    const next = editing
      ? snippets.map((s) => (s.id === editing.id ? item : s))
      : [...snippets, item]
    setSettings({ snippets: next })
    setFormOpen(false)
  }

  const removeSnippet = (id: string): void => {
    setSettings({ snippets: snippets.filter((s) => s.id !== id) })
  }

  const runSnippet = (sn: Snippet, broadcastAll = false): void => {
    const count = sendCommandToTerminal(sn.command, sn.sendEnter, broadcastAll)
    if (!count) return toast('没有已连接的终端可接收命令', 'error')
    if (broadcastAll) toast(`已群发「${sn.name}」到 ${count} 个终端`, 'success')
    else setOpen(false)
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={ref}
          initial={{ opacity: 0, y: 10, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 460, damping: 36 }}
          style={{ transformOrigin: 'bottom right' }}
          className="fixed right-2 bottom-8 z-40 flex max-h-[min(500px,68vh)] w-[min(560px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-line bg-card/95 shadow-[0_20px_60px_-12px_rgb(0_0_0/0.55)] backdrop-blur-xl"
        >
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-4">
            <Code2 size={14} className="text-accent" />
            <span className="text-[13px] font-medium">快捷命令片段</span>
            <span className="text-[11px] text-dim">{snippets.length} 条</span>
            <button onClick={startNew} className="btn btn-primary ml-auto h-7 px-2.5 text-xs">
              <Plus size={13} />
              新建
            </button>
            <button onClick={() => setOpen(false)} className="icon-btn" title="收起 (Esc)">
              <ChevronDown size={15} />
            </button>
          </div>

          {formOpen ? (
            <form onSubmit={saveDraft} className="space-y-3 p-4">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <span className="label">名称</span>
                  <input
                    autoFocus
                    value={draft.name}
                    onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                    placeholder="如：查看 Nginx 日志"
                    className="input h-8"
                  />
                </div>
                <div>
                  <span className="label">分组</span>
                  <input
                    value={draft.group}
                    onChange={(e) => setDraft((d) => ({ ...d, group: e.target.value }))}
                    placeholder="常用"
                    className="input h-8"
                  />
                </div>
              </div>
              <div>
                <span className="label">命令内容</span>
                <textarea
                  rows={3}
                  value={draft.command}
                  onChange={(e) => setDraft((d) => ({ ...d, command: e.target.value }))}
                  placeholder="输入要发送的 Shell 命令…"
                  className="input h-auto resize-none py-2 font-mono text-xs"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-dim">
                <input
                  type="checkbox"
                  checked={draft.sendEnter}
                  onChange={(e) => setDraft((d) => ({ ...d, sendEnter: e.target.checked }))}
                  className="accent-[var(--c-accent)]"
                />
                发送后自动附加回车立即执行
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setFormOpen(false)} className="btn btn-ghost h-8 text-xs">
                  取消
                </button>
                <button type="submit" className="btn btn-primary h-8 text-xs">
                  {editing ? '保存修改' : '添加片段'}
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                <div className="relative flex-1">
                  <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-dim" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索命令名称或内容…"
                    className="input h-7 pl-8 text-xs"
                  />
                </div>
                <div className="flex max-w-[260px] gap-1 overflow-x-auto scrollbar-none">
                  {groups.map((g) => (
                    <button
                      key={g}
                      onClick={() => setGroup(g)}
                      className={clsx(
                        'shrink-0 cursor-pointer rounded-md px-2 py-1 text-[11px] transition-colors',
                        group === g
                          ? 'bg-accent/18 font-medium text-accent'
                          : 'text-dim hover:bg-fg/[0.06] hover:text-fg'
                      )}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {filtered.length === 0 ? (
                  <p className="py-10 text-center text-xs text-dim">暂无匹配的命令片段</p>
                ) : (
                  filtered.map((sn) => (
                    <div
                      key={sn.id}
                      className="group flex items-center gap-2 rounded-lg px-2.5 py-2 transition-colors hover:bg-fg/[0.04]"
                    >
                      <button
                        onClick={() => runSnippet(sn, false)}
                        title="点击发送到当前终端"
                        className="min-w-0 flex-1 cursor-pointer text-left"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[12.5px] font-medium text-fg">{sn.name}</span>
                          <span className="rounded bg-fg/[0.06] px-1.5 py-0.5 text-[10px] text-dim">
                            {sn.group || '默认'}
                          </span>
                          {!sn.sendEnter && (
                            <span className="text-[10px] text-dim/70">仅粘贴</span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-dim">{sn.command}</div>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          title="发送到当前终端"
                          onClick={() => runSnippet(sn, false)}
                          className="icon-btn text-accent"
                        >
                          <Play size={13} />
                        </button>
                        <button
                          title="群发到所有已连接终端"
                          onClick={() => runSnippet(sn, true)}
                          className="icon-btn"
                        >
                          <Radio size={13} />
                        </button>
                        <button
                          title="编辑"
                          onClick={() => startEdit(sn)}
                          className="icon-btn opacity-0 group-hover:opacity-100"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          title="删除"
                          onClick={() => removeSnippet(sn.id)}
                          className="icon-btn text-err opacity-0 group-hover:opacity-100"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
