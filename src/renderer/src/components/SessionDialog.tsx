import { useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, FileKey, FolderOpen, KeyRound, Server, Shield, X } from 'lucide-react'
import type { AuthType, Session, SessionInput } from '../../../shared/types'
import { errorMessage, useStore } from '../store'

const SESSION_COLORS = [
  { color: undefined, label: '无标记' },
  { color: '#ef4444', label: '生产 (红)' },
  { color: '#f97316', label: '预发 (橙)' },
  { color: '#eab308', label: '测试 (黄)' },
  { color: '#22c55e', label: '开发 (绿)' },
  { color: '#3b82f6', label: '蓝色' },
  { color: '#a855f7', label: '紫色' }
]

export function SessionDialog(): React.JSX.Element {
  const dialog = useStore((s) => s.dialog)
  const closeDialog = useStore((s) => s.closeDialog)

  return (
    <AnimatePresence>
      {dialog && (
        <motion.div
          key="dialog"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => e.target === e.currentTarget && closeDialog()}
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm"
        >
          <DialogBody session={dialog.session} initial={dialog.initial} />
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function DialogBody({
  session,
  initial
}: {
  session?: Session
  initial?: Partial<SessionInput>
}): React.JSX.Element {
  const sessions = useStore((s) => s.sessions)
  const saveSession = useStore((s) => s.saveSession)
  const closeDialog = useStore((s) => s.closeDialog)
  const openTab = useStore((s) => s.openTab)
  const editing = !!session
  const seed = session ?? initial

  const [form, setForm] = useState({
    name: seed?.name ?? '',
    group: seed?.group ?? '',
    host: seed?.host ?? '',
    port: String(seed?.port ?? 22),
    username: seed?.username ?? 'root',
    authType: (seed?.authType ?? 'password') as AuthType,
    privateKeyPath: seed?.privateKeyPath ?? '',
    secret: '',
    color: seed?.color ?? '',
    jumpSessionId: seed?.jumpSessionId ?? '',
    startupCommand: seed?.startupCommand ?? '',
    autoReconnect: !!seed?.autoReconnect
  })
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(seed?.jumpSessionId || seed?.startupCommand || seed?.autoReconnect)
  )
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]): void =>
    setForm((f) => ({ ...f, [key]: value }))

  const groups = [...new Set(sessions.map((s) => s.group).filter(Boolean))]
  const jumpCandidates = sessions.filter((s) => s.id !== session?.id)
  const secretKept = editing && session.hasSecret && session.authType === form.authType

  const submit = async (connectAfter: boolean): Promise<void> => {
    const port = Number(form.port)
    if (!form.host.trim()) return setError('请填写主机地址')
    if (!form.username.trim()) return setError('请填写用户名')
    if (!Number.isInteger(port) || port < 1 || port > 65535) return setError('端口应为 1–65535')
    if (form.authType === 'key' && !form.privateKeyPath) return setError('请选择私钥文件')

    setError('')
    setSaving(true)
    try {
      const saved = await saveSession({
        id: session?.id,
        name: form.name.trim() || form.host.trim(),
        group: form.group.trim(),
        host: form.host.trim(),
        port,
        username: form.username.trim(),
        authType: form.authType,
        privateKeyPath: form.authType === 'key' ? form.privateKeyPath : undefined,
        secret:
          form.authType === 'agent'
            ? ''
            : form.secret || (secretKept ? undefined : ''),
        color: form.color || undefined,
        pinned: session?.pinned,
        lastConnectedAt: session?.lastConnectedAt,
        jumpSessionId: form.jumpSessionId || undefined,
        startupCommand: form.startupCommand.trim() || undefined,
        autoReconnect: form.autoReconnect || undefined,
        portForwards: session?.portForwards
      })
      closeDialog()
      if (connectAfter) openTab(saved)
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  const pickKey = async (): Promise<void> => {
    const path = await window.api.dialog.openPrivateKey()
    if (path) set('privateKeyPath', path)
  }

  return (
    <motion.form
      initial={{ opacity: 0, scale: 0.96, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: 12 }}
      transition={{ type: 'spring', duration: 0.35, bounce: 0.15 }}
      onSubmit={(e) => {
        e.preventDefault()
        void submit(true)
      }}
      onKeyDown={(e) => e.key === 'Escape' && closeDialog()}
      className="flex max-h-[88vh] w-[540px] flex-col overflow-hidden rounded-2xl border border-line bg-card/95 shadow-[0_24px_80px_-16px_rgb(0_0_0/0.55)] backdrop-blur-xl"
    >
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-6 py-4">
        <div className="grid h-9 w-9 place-items-center rounded-lg bg-accent/12 text-accent">
          <Server size={17} />
        </div>
        <div>
          <h2 className="text-[15px] font-medium">{editing ? '编辑会话' : '新建会话'}</h2>
          <p className="text-xs text-dim">配置 SSH 连接、认证与跳板机信息</p>
        </div>
        <button type="button" onClick={closeDialog} className="icon-btn ml-auto">
          <X size={16} />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <div className="grid grid-cols-2 gap-3">
          <Field label="名称">
            <input
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="默认使用主机地址"
              className="input"
            />
          </Field>
          <Field label="分组">
            <input
              value={form.group}
              onChange={(e) => set('group', e.target.value)}
              placeholder="默认分组"
              list="session-groups"
              className="input"
            />
            <datalist id="session-groups">
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </Field>
        </div>

        <div className="flex gap-3">
          <Field label="主机" className="flex-1">
            <input
              autoFocus
              value={form.host}
              onChange={(e) => set('host', e.target.value)}
              placeholder="IP 或域名"
              className="input"
            />
          </Field>
          <Field label="端口" className="w-24">
            <input
              value={form.port}
              onChange={(e) => set('port', e.target.value.replace(/\D/g, ''))}
              className="input"
            />
          </Field>
        </div>

        <Field label="用户名">
          <input
            value={form.username}
            onChange={(e) => set('username', e.target.value)}
            className="input"
          />
        </Field>

        <Field label="认证方式">
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-panel p-1">
            {(
              [
                ['password', '密码', KeyRound],
                ['key', '私钥', FileKey],
                ['agent', 'SSH Agent', Shield]
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                onClick={() => set('authType', value)}
                className={clsx(
                  'relative flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md text-[12.5px] transition',
                  form.authType === value ? 'text-fg' : 'text-dim hover:text-fg'
                )}
              >
                {form.authType === value && (
                  <motion.span
                    layoutId="auth-pill"
                    className="absolute inset-0 rounded-md border border-line bg-card shadow"
                  />
                )}
                <Icon size={13} className="relative" />
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
        </Field>

        {form.authType === 'key' && (
          <Field label="私钥文件">
            <div className="flex gap-2">
              <input
                value={form.privateKeyPath}
                onChange={(e) => set('privateKeyPath', e.target.value)}
                placeholder="例如 C:\Users\me\.ssh\id_ed25519"
                className="input"
              />
              <button type="button" onClick={pickKey} className="btn btn-ghost shrink-0 px-3">
                <FolderOpen size={14} />
                浏览
              </button>
            </div>
          </Field>
        )}

        {form.authType === 'agent' ? (
          <p className="rounded-lg border border-line bg-panel/45 px-3 py-2 text-xs text-dim">
            将自动使用系统 SSH Agent（Windows OpenSSH Agent 管道或 POSIX <code className="font-mono">SSH_AUTH_SOCK</code>）中的密钥认证。
          </p>
        ) : (
          <Field label={form.authType === 'key' ? '密码短语（可选）' : '密码'}>
            <input
              type="password"
              value={form.secret}
              onChange={(e) => set('secret', e.target.value)}
              placeholder={secretKept ? '已保存，留空则保持不变' : '留空则在连接时询问'}
              className="input"
            />
          </Field>
        )}

        <Field label="环境色标（区分生产 / 测试主机）">
          <div className="flex items-center gap-2">
            {SESSION_COLORS.map(({ color, label }) => {
              const selected = (form.color || undefined) === color
              return (
                <button
                  key={label}
                  type="button"
                  title={label}
                  onClick={() => set('color', color ?? '')}
                  style={
                    color
                      ? {
                          background: color,
                          boxShadow: selected ? `0 0 0 2px var(--c-card), 0 0 0 4px ${color}` : undefined
                        }
                      : undefined
                  }
                  className={clsx(
                    'grid h-6 w-6 cursor-pointer place-items-center rounded-full transition-transform hover:scale-110',
                    !color &&
                      (selected
                        ? 'border-2 border-accent bg-panel text-accent'
                        : 'border border-line bg-panel text-dim')
                  )}
                >
                  {selected &&
                    (color ? (
                      <Check size={12} strokeWidth={3} className="text-white drop-shadow" />
                    ) : (
                      <X size={11} />
                    ))}
                </button>
              )
            })}
          </div>
        </Field>

        <div className="rounded-xl border border-line bg-panel/30">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between px-3.5 py-2.5 text-xs font-medium text-dim hover:text-fg"
          >
            <span>高级选项（跳板机、自动重连、登录脚本）</span>
            <ChevronDown
              size={14}
              className={clsx('transition-transform duration-200', showAdvanced && 'rotate-180')}
            />
          </button>
          {showAdvanced && (
            <div className="space-y-3.5 border-t border-line px-3.5 py-3.5">
              <Field label="跳板机 (ProxyJump)">
                <select
                  value={form.jumpSessionId}
                  onChange={(e) => set('jumpSessionId', e.target.value)}
                  className="input bg-card"
                >
                  <option value="">直连（不使用跳板机）</option>
                  {jumpCandidates.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.username}@{s.host}:{s.port})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="登录后自动执行命令（可选）">
                <input
                  value={form.startupCommand}
                  onChange={(e) => set('startupCommand', e.target.value)}
                  placeholder="例如 cd /srv/app && tmux attach || tmux"
                  className="input font-mono text-xs"
                />
              </Field>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-dim">
                <input
                  type="checkbox"
                  checked={form.autoReconnect}
                  onChange={(e) => set('autoReconnect', e.target.checked)}
                  className="accent-[var(--c-accent)]"
                />
                连接意外断开时自动重连（指数退避，最多 5 次）
              </label>
            </div>
          )}
        </div>

        {error && <p className="text-[12.5px] text-err">{error}</p>}
      </div>

      <div className="flex shrink-0 justify-end gap-2 border-t border-line bg-panel/50 px-6 py-4">
        <button type="button" onClick={closeDialog} className="btn btn-ghost">
          取消
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void submit(false)}
          className="btn btn-ghost"
        >
          保存
        </button>
        <button type="submit" disabled={saving} className="btn btn-primary">
          保存并连接
        </button>
      </div>
    </motion.form>
  )
}

function Field({
  label,
  className,
  children
}: {
  label: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={className}>
      <span className="label">{label}</span>
      {children}
    </div>
  )
}
