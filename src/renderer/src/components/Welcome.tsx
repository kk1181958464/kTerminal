import { useMemo, useState } from 'react'
import { motion, type Variants } from 'framer-motion'
import {
  ArrowRight,
  ChevronDown,
  FolderOpen,
  FolderSync,
  Monitor,
  Pin,
  Plus,
  ShieldCheck,
  TerminalSquare,
  Zap
} from 'lucide-react'
import { openMenuAt, toast, useStore } from '../store'
import { parseQuickConnect } from '../quickConnect'
import { Avatar } from './ui'

const container: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.05, delayChildren: 0.05 } }
}
const item: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 300, damping: 30 } }
}

const features = [
  { icon: TerminalSquare, title: '多标签与分屏', desc: 'SSH / 本地终端、跳板机与端口转发' },
  { icon: FolderSync, title: '双栏 SFTP', desc: '拖拽直传、断点续传与远程编辑' },
  { icon: ShieldCheck, title: '安全存储', desc: '系统加密凭据与主机指纹校验' }
]

export function Welcome(): React.JSX.Element {
  const sessions = useStore((s) => s.sessions)
  const localShells = useStore((s) => s.localShells)
  const openTab = useStore((s) => s.openTab)
  const openQuickTab = useStore((s) => s.openQuickTab)
  const openDialog = useStore((s) => s.openDialog)
  const openLocalTab = useStore((s) => s.openLocalTab)
  const openLocalTabIn = useStore((s) => s.openLocalTabIn)
  const [quickInput, setQuickInput] = useState('')

  const mac = window.electron.process.platform === 'darwin'
  const mod = mac ? '⌘' : 'Ctrl'

  const shortcuts: [string[], string][] = [
    [[mod, 'K'], '命令面板 / 直连'],
    [[mod, 'Shift', 'T'], '本地终端'],
    [mac ? ['⌘', 'F'] : ['Ctrl', 'Shift', 'F'], '终端内查找'],
    [['Ctrl', 'Shift', 'D'], '左右分屏'],
    [['Ctrl', 'Shift', 'C'], '复制选中'],
    [['Ctrl', 'Shift', 'V'], '粘贴文本 / 图片'],
    [mac ? ['⌘', 'W'] : ['Ctrl', 'Shift', 'W'], '关闭当前标签'],
    [['Ctrl', 'Tab'], '切换标签'],
    [[mod, ','], '打开设置'],
    [['双击会话'], '快速连接']
  ]

  const recentSessions = useMemo(
    () =>
      [...sessions]
        .sort(
          (a, b) =>
            Number(!!b.pinned) - Number(!!a.pinned) || (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0)
        )
        .slice(0, 6),
    [sessions]
  )

  const handleQuickConnect = (e: React.FormEvent): void => {
    e.preventDefault()
    const target = parseQuickConnect(quickInput)
    if (!target) return toast('请输入有效地址，例如 root@192.168.1.10 或 user@host:2222', 'error')
    setQuickInput('')
    openQuickTab(target)
  }

  return (
    <div className="absolute inset-0 pr-2 pb-2">
      <div className="surface relative h-full overflow-y-auto">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-72"
          style={{
            background:
              'radial-gradient(600px 220px at 50% 0%, color-mix(in srgb, var(--c-accent) 14%, transparent), transparent)'
          }}
        />
        <motion.div
          variants={container}
          initial="hidden"
          animate="show"
          className="relative mx-auto flex max-w-2xl flex-col px-8 pt-[9vh] pb-12"
        >
          <motion.div variants={item} className="flex items-center gap-4">
            <div
              className="grid h-14 w-14 place-items-center rounded-2xl bg-accent text-accent-fg"
              style={{ boxShadow: '0 10px 40px -8px color-mix(in srgb, var(--c-accent) 60%, transparent)' }}
            >
              <TerminalSquare size={26} />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">欢迎使用 kTerminal</h1>
              <p className="mt-1 text-[13px] text-dim">SSH 终端、本地 Shell 与 SFTP 文件传输，一个窗口搞定</p>
            </div>
          </motion.div>

          <motion.div variants={item} className="mt-7 flex flex-wrap items-center gap-2">
            <button onClick={() => openDialog()} className="btn btn-primary h-10 px-5">
              <Plus size={16} />
              新建会话
            </button>
            <div className="inline-flex">
              <button
                onClick={() => openLocalTab()}
                className="btn btn-ghost h-10 rounded-r-none border-r-0 px-4"
              >
                <Monitor size={16} />
                本地终端
              </button>
              <button
                title="选择 Shell 或工作目录"
                onClick={(e) =>
                  openMenuAt(
                    e.currentTarget,
                    localShells.map((shell) => ({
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
                className="btn btn-ghost h-10 rounded-l-none px-2.5"
              >
                <ChevronDown size={15} />
              </button>
            </div>
            <form onSubmit={handleQuickConnect} className="flex min-w-[230px] flex-1 items-center gap-1.5">
              <div className="relative flex-1">
                <Zap size={13} className="absolute top-1/2 left-3 -translate-y-1/2 text-dim" />
                <input
                  value={quickInput}
                  onChange={(e) => setQuickInput(e.target.value)}
                  placeholder="快速直连：user@host[:port]"
                  className="input h-10 bg-panel/60 pl-8 font-mono text-[12.5px]"
                />
              </div>
              {quickInput.trim() && (
                <button type="submit" className="btn btn-primary h-10 px-3.5 text-xs">
                  连接
                </button>
              )}
            </form>
          </motion.div>

          {recentSessions.length > 0 && (
            <motion.section variants={item} className="mt-9">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-medium text-dim">最近与置顶会话</h2>
                <span className="text-[11px] text-dim/70">点击立即连接</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {recentSessions.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => openTab(s)}
                    className="group relative flex cursor-pointer items-center gap-3 overflow-hidden rounded-xl border border-line bg-panel/50 p-3 text-left transition-[border-color,background-color,transform] duration-200 hover:-translate-y-px hover:border-accent/40 hover:bg-panel"
                  >
                    {s.color && (
                      <span
                        style={{ background: s.color }}
                        className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full"
                      />
                    )}
                    <Avatar name={s.name} size={34} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px]">{s.name}</span>
                        {s.pinned && <Pin size={11} className="shrink-0 text-accent" />}
                      </div>
                      <div className="truncate font-mono text-[11px] text-dim">
                        {s.username}@{s.host}
                        {s.port !== 22 ? `:${s.port}` : ''}
                      </div>
                    </div>
                    <ArrowRight
                      size={15}
                      className="-translate-x-1 text-accent opacity-0 transition duration-200 group-hover:translate-x-0 group-hover:opacity-100"
                    />
                  </button>
                ))}
              </div>
            </motion.section>
          )}

          {sessions.length === 0 && (
            <motion.section variants={item} className="mt-10 grid grid-cols-3 gap-2">
              {features.map(({ icon: Icon, title, desc }) => (
                <div key={title} className="rounded-xl border border-line/70 p-4">
                  <Icon size={17} className="mb-3 text-accent" />
                  <div className="text-[13px]">{title}</div>
                  <div className="mt-0.5 text-[11.5px] text-dim">{desc}</div>
                </div>
              ))}
            </motion.section>
          )}

          <motion.section variants={item} className="mt-9">
            <h2 className="mb-3 text-xs font-medium text-dim">快捷键</h2>
            <div className="grid grid-cols-2 gap-x-8 gap-y-2.5">
              {shortcuts.map(([keys, label]) => (
                <div key={label} className="flex items-center justify-between text-[12.5px]">
                  <span className="text-dim">{label}</span>
                  <span className="flex gap-1">
                    {keys.map((k) => (
                      <kbd key={k} className="kbd">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </motion.section>
        </motion.div>
      </div>
    </div>
  )
}
