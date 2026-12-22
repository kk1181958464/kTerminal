import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  File,
  FileArchive,
  FileCode2,
  FileDown,
  FileImage,
  FilePen,
  FileSearch,
  FileStack,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSymlink,
  HardDrive,
  Home,
  Laptop,
  Link2,
  Monitor,
  Pencil,
  RotateCw,
  Search,
  Server,
  Settings2,
  Shield,
  TerminalSquare,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import type { ConflictPolicy, FileEntry, FilePreviewResult, TransferDirection } from '../../../shared/types'
import {
  choiceDialog,
  confirmDialog,
  errorMessage,
  openMenu,
  openMenuAt,
  promptDialog,
  toast,
  useStore,
  type MenuEntry,
  type Tab
} from '../store'
import { formatSize, formatTime } from '../format'
import { useSettings } from '../settings'

type Kind = 'local' | 'remote'
const DRAG_MIME = (kind: Kind): string => `application/x-xssh-${kind}`

interface PaneApi {
  home(): Promise<string>
  list(dir: string): Promise<FileEntry[]>
  mkdir(dir: string, name: string): Promise<void>
  rename(dir: string, from: string, to: string): Promise<void>
  remove(entries: FileEntry[]): Promise<void>
}

function parentOf(kind: Kind, path: string): string | null {
  if (kind === 'remote' || path.startsWith('/')) {
    if (path === '/') return null
    const i = path.replace(/\/+$/, '').lastIndexOf('/')
    return i <= 0 ? '/' : path.slice(0, i)
  }
  if (!path) return null
  if (/^[a-z]:\\?$/i.test(path)) return ''
  const trimmed = path.replace(/\\+$/, '')
  const parent = trimmed.slice(0, trimmed.lastIndexOf('\\'))
  return /^[a-z]:$/i.test(parent) ? parent + '\\' : parent
}

const extIcons: [RegExp, typeof File][] = [
  [/\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i, FileImage],
  [/\.(zip|gz|tgz|tar|rar|7z|xz|bz2|deb|rpm)$/i, FileArchive],
  [
    /\.(js|ts|tsx|jsx|py|sh|go|rs|java|c|cpp|h|json|ya?ml|toml|xml|html|css|conf|ini|sql|php|rb)$/i,
    FileCode2
  ],
  [/\.(txt|md|log|csv)$/i, FileText]
]

function EntryIcon({ entry, kind }: { entry: FileEntry; kind: Kind }): React.JSX.Element {
  if (kind === 'local' && /^[a-z]:\\$/i.test(entry.path))
    return <HardDrive size={15} className="shrink-0 text-dim" />
  if (entry.isDir) {
    const Icon = entry.isLink ? FolderSymlink : Folder
    return <Icon size={15} className="shrink-0 fill-folder/20 text-folder" />
  }
  const Icon = extIcons.find(([re]) => re.test(entry.name))?.[1] ?? File
  return <Icon size={15} className="shrink-0 text-dim" />
}

export function FilePanel({
  paneId,
  connected,
  remoteCwd,
  host,
  stacked
}: {
  tab: Tab
  paneId: string
  connected: boolean
  remoteCwd?: string
  host: string
  /** Local above remote (right-side column) instead of side by side. */
  stacked: boolean
}): React.JSX.Element {
  const ratio = useStore((s) => s.filePaneRatio)
  const setRatio = useStore((s) => s.setFilePaneRatio)
  const columnRef = useRef<HTMLDivElement>(null)
  const [dragRatio, setDragRatio] = useState<number | null>(null)
  const snap = (v: number): number => (v < 0.12 ? 0 : v > 0.88 ? 1 : v)
  const localShare = snap(dragRatio ?? ratio)
  const [localPath, setLocalPath] = useState<string | null>(null)
  const [remotePath, setRemotePath] = useState<string | null>(null)
  const [followTerm, setFollowTerm] = useState(false)
  const [prevCwd, setPrevCwd] = useState(remoteCwd)

  // Auto-follow terminal's OSC 7 cwd when enabled.
  if (remoteCwd !== prevCwd) {
    setPrevCwd(remoteCwd)
    if (followTerm && connected && remoteCwd && remoteCwd !== remotePath) {
      setRemotePath(remoteCwd)
    }
  }

  useEffect(() => {
    window.api.local.home().then(setLocalPath)
  }, [])

  useEffect(() => {
    if (connected && remotePath === null)
      window.api.sftp
        .home(paneId)
        .then(setRemotePath)
        .catch((e) => toast(`无法打开 SFTP：${errorMessage(e)}`, 'error'))
  }, [connected, remotePath, paneId])

  const transfer = async (
    direction: TransferDirection,
    sources: string[],
    targetDir: string | null
  ): Promise<void> => {
    if (!sources.length) return
    if (!connected) {
      toast('会话未连接', 'error')
      return
    }
    if (targetDir === null) return
    if (direction === 'download' && !targetDir) {
      toast('请先在本地面板打开一个文件夹', 'error')
      return
    }
    const req = { tabId: paneId, direction, sources, targetDir }
    let conflictPolicy: ConflictPolicy = 'overwrite'
    try {
      const conflicts = await window.api.transfer.checkConflicts(req)
      if (conflicts.length) {
        const preview =
          conflicts.slice(0, 4).join('、') + (conflicts.length > 4 ? ` 等 ${conflicts.length} 项` : '')
        const choice = await choiceDialog<ConflictPolicy>({
          title: '目标位置已存在同名文件',
          message: `以下项目在目标目录中已存在：\n${preview}\n\n请选择处理方式：`,
          options: [
            { value: 'skip', label: '跳过已有' },
            { value: 'rename', label: '重命名保留' },
            { value: 'overwrite', label: '覆盖', primary: true, danger: true }
          ]
        })
        if (!choice) return
        conflictPolicy = choice
      }
    } catch {
      // Proceed with default overwrite if conflict check fails.
    }
    await window.api.transfer.start({ ...req, conflictPolicy })
  }

  const localApi = useMemo<PaneApi>(
    () => ({
      home: () => window.api.local.home(),
      list: (dir) => window.api.local.list(dir),
      mkdir: (dir, name) => window.api.local.mkdir(dir, name),
      rename: (dir, from, to) => window.api.local.rename(dir, from, to),
      remove: (entries) => window.api.local.remove(entries.map((e) => e.path))
    }),
    []
  )
  const remoteApi = useMemo<PaneApi>(
    () => ({
      home: () => window.api.sftp.home(paneId),
      list: (dir) => window.api.sftp.list(paneId, dir),
      mkdir: (dir, name) => window.api.sftp.mkdir(paneId, dir, name),
      rename: (dir, from, to) => window.api.sftp.rename(paneId, dir, from, to),
      remove: (entries) => window.api.sftp.remove(paneId, entries)
    }),
    [paneId]
  )

  const startSplit = (e: React.MouseEvent): void => {
    e.preventDefault()
    const rect = columnRef.current!.getBoundingClientRect()
    let latest = localShare
    const onMove = (ev: MouseEvent): void => {
      latest = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height))
      setDragRatio(latest)
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      setRatio(snap(latest))
      setDragRatio(null)
    }
    document.body.style.cursor = 'row-resize'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const localPane = (
    <FilePane
      kind="local"
      tabId={paneId}
      title="本地"
      api={localApi}
      path={localPath}
      setPath={setLocalPath}
      ready
      onSend={(paths) => void transfer('upload', paths, remotePath)}
      onReceive={(paths, dir) => void transfer('download', paths, dir)}
    />
  )
  const remotePane = (
    <FilePane
      kind="remote"
      tabId={paneId}
      title={host}
      api={remoteApi}
      path={remotePath}
      setPath={setRemotePath}
      ready={connected}
      followTerm={followTerm}
      remoteCwd={remoteCwd}
      onToggleFollow={() => {
        const next = !followTerm
        setFollowTerm(next)
        if (next && remoteCwd) setRemotePath(remoteCwd)
        toast(next ? '已开启跟随终端目录（需 Shell 支持 OSC 7）' : '已关闭跟随终端目录', 'info')
      }}
      onSend={(paths) => void transfer('download', paths, localPath)}
      onReceive={(paths, dir) => void transfer('upload', paths, dir)}
    />
  )

  if (!stacked)
    return (
      <div className="flex h-full gap-2">
        {localPane}
        {remotePane}
      </div>
    )

  const localCollapsed = localShare === 0
  const remoteCollapsed = localShare === 1

  return (
    <div ref={columnRef} className="flex h-full flex-col">
      {localCollapsed && <CollapsedPane kind="local" title="本地" onExpand={() => setRatio(0.5)} />}
      <div
        style={
          localCollapsed
            ? { display: 'none' }
            : remoteCollapsed
              ? undefined
              : { height: `calc(${localShare * 100}% - 4px)` }
        }
        className={clsx('flex min-h-0', remoteCollapsed ? 'flex-1' : 'shrink-0')}
      >
        {localPane}
      </div>
      <div
        onMouseDown={startSplit}
        onDoubleClick={() => setRatio(0.5)}
        title="拖动调整比例，拖到顶部或底部可收起一栏，双击恢复"
        className="group flex h-2 shrink-0 cursor-row-resize items-center justify-center"
      >
        <div className="h-[3px] w-10 rounded-full bg-fg/10 transition-colors group-hover:bg-accent/70" />
      </div>
      <div
        style={remoteCollapsed ? { display: 'none' } : undefined}
        className="flex min-h-0 flex-1"
      >
        {remotePane}
      </div>
      {remoteCollapsed && (
        <CollapsedPane kind="remote" title={host} onExpand={() => setRatio(0.5)} />
      )}
    </div>
  )
}

function CollapsedPane({
  kind,
  title,
  onExpand
}: {
  kind: Kind
  title: string
  onExpand: () => void
}): React.JSX.Element {
  const Icon = kind === 'remote' ? Server : Monitor
  const Arrow = kind === 'remote' ? ChevronUp : ChevronDown
  return (
    <button
      onClick={onExpand}
      title="展开"
      className="surface flex h-8 shrink-0 cursor-pointer items-center gap-2 px-3 text-[12px] text-dim transition-colors hover:border-fg/15 hover:text-fg"
    >
      <Icon size={12} />
      <span className="truncate">{title}</span>
      <span className="ml-auto flex items-center gap-1 text-[11px]">
        展开
        <Arrow size={12} />
      </span>
    </button>
  )
}

interface PaneProps {
  kind: Kind
  tabId: string
  title: string
  api: PaneApi
  path: string | null
  setPath(path: string): void
  ready: boolean
  followTerm?: boolean
  remoteCwd?: string
  onToggleFollow?: () => void
  onSend(paths: string[]): void
  onReceive(paths: string[], dir: string): void
}

type SortKey = 'name' | 'size' | 'mtime'
const ROW_HEIGHT = 28
const OVERSCAN = 10

function cdInTerminal(tabId: string, dir: string): void {
  const escaped = `'${dir.replace(/'/g, "'\\''")}'`
  window.api.ssh.write(tabId, `cd ${escaped}\r`)
}

function FilePane({
  kind,
  tabId,
  title,
  api,
  path,
  setPath,
  ready,
  followTerm,
  remoteCwd,
  onToggleFollow,
  onSend,
  onReceive
}: PaneProps): React.JSX.Element {
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: 'name', asc: true })
  const [showHidden, setShowHidden] = useState(() => useSettings.getState().showHiddenFiles)
  const [pathInput, setPathInput] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [filterText, setFilterText] = useState('')
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [chmodEntry, setChmodEntry] = useState<FileEntry | null>(null)
  const [previewState, setPreviewState] = useState<{ entry: FileEntry; data: FilePreviewResult } | null>(null)

  const lastDone = useStore((s) => s.lastDone)
  const remoteChanged = useStore((s) => s.remoteChanged)
  const editor = useStore((s) => s.editor)
  const other: Kind = kind === 'local' ? 'remote' : 'local'
  const isRemote = kind === 'remote'
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const loadSeqRef = useRef(0)
  const [paneWidth, setPaneWidth] = useState(600)
  const [scrollTop, setScrollTop] = useState(0)
  const [listHeight, setListHeight] = useState(400)

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setPaneWidth(entry.contentRect.width))
    observer.observe(rootRef.current!)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setListHeight(entry.contentRect.height))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const load = useCallback(
    async (dir: string) => {
      const seq = ++loadSeqRef.current
      setLoading(true)
      setError('')
      try {
        const result = await api.list(dir)
        if (seq !== loadSeqRef.current) return
        setEntries(result)
      } catch (e) {
        if (seq !== loadSeqRef.current) return
        setError(errorMessage(e))
        setEntries([])
      } finally {
        if (seq === loadSeqRef.current) setLoading(false)
      }
    },
    [api]
  )

  useEffect(() => {
    setPathInput(path ?? '')
    setSelected(new Set())
    setFilterText('')
    if (listRef.current) listRef.current.scrollTop = 0
    setScrollTop(0)
    if (path !== null && ready) load(path)
  }, [path, ready, load])

  useEffect(() => {
    if (!lastDone || path === null) return
    const mine = isRemote
      ? lastDone.direction === 'upload' && lastDone.tabId === tabId
      : lastDone.direction === 'download'
    if (mine && lastDone.targetDir === path) load(path)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastDone])

  useEffect(() => {
    if (isRemote && remoteChanged?.tabId === tabId && remoteChanged.dir === path && path !== null)
      load(path)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteChanged])

  const visible = useMemo(() => {
    const q = filterText.trim().toLowerCase()
    const list = entries.filter(
      (e) => (showHidden || !e.name.startsWith('.')) && (!q || e.name.toLowerCase().includes(q))
    )
    const dir = sort.asc ? 1 : -1
    return list.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      if (sort.key === 'size' && a.size !== b.size) return (a.size - b.size) * dir
      if (sort.key === 'mtime' && a.mtime !== b.mtime) return (a.mtime - b.mtime) * dir
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) * dir
    })
  }, [entries, showHidden, filterText, sort])

  const selection = visible.filter((e) => selected.has(e.path))
  const parent = path === null ? null : parentOf(kind, path)
  const atDrives = kind === 'local' && path === ''

  const refresh = (): void => {
    if (path !== null) load(path)
  }

  const open = (entry: FileEntry): void => {
    if (entry.isDir) setPath(entry.path)
    else onSend([entry.path])
  }

  const rename = async (entry: FileEntry): Promise<void> => {
    const name = await promptDialog({ title: '重命名', defaultValue: entry.name, okText: '重命名' })
    if (!name || name === entry.name || path === null) return
    try {
      await api.rename(path, entry.name, name)
      refresh()
    } catch (e) {
      toast(`重命名失败：${errorMessage(e)}`, 'error')
    }
  }

  const remove = async (targets: FileEntry[]): Promise<void> => {
    if (!targets.length || atDrives) return
    const names =
      targets
        .slice(0, 3)
        .map((t) => t.name)
        .join('、') + (targets.length > 3 ? ' 等' : '')
    const ok = await confirmDialog({
      title: `删除 ${targets.length} 项？`,
      message: `${names}\n${isRemote ? '远程文件删除后无法恢复。' : '文件将被移至回收站。'}`,
      okText: '删除',
      danger: true
    })
    if (!ok) return
    try {
      await api.remove(targets)
      toast(`已删除 ${targets.length} 项`, 'success')
    } catch (e) {
      toast(`删除失败：${errorMessage(e)}`, 'error')
    }
    refresh()
  }

  const mkdir = async (): Promise<void> => {
    if (path === null || atDrives) return
    const name = await promptDialog({
      title: '新建文件夹',
      placeholder: '文件夹名称',
      okText: '创建'
    })
    if (!name) return
    try {
      await api.mkdir(path, name)
      refresh()
    } catch (e) {
      toast(`创建失败：${errorMessage(e)}`, 'error')
    }
  }

  const select = (e: React.MouseEvent, entry: FileEntry, index: number): void => {
    if (e.shiftKey && anchor) {
      const a = visible.findIndex((x) => x.path === anchor)
      const [from, to] = [Math.min(a, index), Math.max(a, index)]
      setSelected(new Set(visible.slice(from, to + 1).map((x) => x.path)))
      return
    }
    if (e.ctrlKey) {
      const next = new Set(selected)
      if (next.has(entry.path)) next.delete(entry.path)
      else next.add(entry.path)
      setSelected(next)
    } else {
      setSelected(new Set([entry.path]))
    }
    setAnchor(entry.path)
  }

  const openPlaces = async (el: HTMLElement): Promise<void> => {
    const { drives, folders } = await window.api.local.places()
    const current = path?.slice(0, 2).toUpperCase()
    const folderIcons: Record<string, typeof File> = {
      桌面: Laptop,
      下载: FileDown,
      文档: FileStack,
      主目录: Home
    }
    openMenuAt(el, [
      ...drives.map((d) => ({
        label: d.path === '/' ? '根目录 /' : `本地磁盘 (${d.name})`,
        icon: HardDrive,
        hint: d.total ? `可用 ${formatSize(d.free)} / ${formatSize(d.total)}` : undefined,
        active: d.name === current,
        onClick: () => setPath(d.path)
      })),
      { label: '此电脑', icon: Monitor, active: atDrives, onClick: () => setPath('') },
      'sep',
      ...folders.map((f) => ({
        label: f.name,
        icon: folderIcons[f.name],
        onClick: () => setPath(f.path)
      }))
    ])
  }

  const editRemote = async (entry: FileEntry): Promise<void> => {
    if (
      entry.size > 20 * 1024 * 1024 &&
      !(await confirmDialog({
        title: '文件较大',
        message: `${entry.name} 大小为 ${formatSize(entry.size)}，确定要下载并用编辑器打开吗？`,
        okText: '打开'
      }))
    )
      return
    try {
      const name = await window.api.edit.open(tabId, entry.path)
      toast(`已用 ${name} 打开 ${entry.name}，保存后自动上传`, 'info')
    } catch (e) {
      toast(`打开失败：${errorMessage(e)}`, 'error')
    }
  }

  const previewRemote = async (entry: FileEntry): Promise<void> => {
    try {
      const data = await window.api.sftp.preview(tabId, entry.path)
      setPreviewState({ entry, data })
    } catch (e) {
      toast(`预览失败：${errorMessage(e)}`, 'error')
    }
  }

  const chooseEditor = async (): Promise<void> => {
    const chosen = await window.api.edit.chooseEditor()
    if (chosen) {
      useStore.setState({ editor: chosen })
      toast(`默认编辑器已设为 ${chosen.name}`, 'success')
    }
  }

  const resetEditor = async (): Promise<void> => {
    const detected = await window.api.edit.resetEditor()
    useStore.setState({ editor: detected })
    toast(`已恢复自动检测：${detected.name}`, 'success')
  }

  const sendLabel = isRemote ? '下载到本地' : '上传到远程'
  const SendIcon = isRemote ? Download : Upload

  const rowMenu = (e: React.MouseEvent, entry: FileEntry): void => {
    let targets = selection
    if (!selected.has(entry.path)) {
      setSelected(new Set([entry.path]))
      setAnchor(entry.path)
      targets = [entry]
    }
    const single = targets.length === 1
    const items: MenuEntry[] = []
    if (single && entry.isDir)
      items.push({ label: '打开', icon: FolderOpen, onClick: () => setPath(entry.path) })
    if (isRemote && single && !entry.isDir) {
      items.push({
        label: '快速预览',
        icon: FileSearch,
        onClick: () => void previewRemote(entry)
      })
      items.push({
        label: '用本地编辑器打开',
        icon: FilePen,
        hint: editor?.name,
        onClick: () => void editRemote(entry)
      })
      items.push({ label: '选择编辑器…', icon: Settings2, onClick: () => void chooseEditor() })
      if (editor?.custom)
        items.push({ label: '恢复自动检测编辑器', icon: RotateCw, onClick: () => void resetEditor() })
      items.push('sep')
    }
    if (!atDrives)
      items.push({
        label: sendLabel,
        icon: SendIcon,
        onClick: () => onSend(targets.map((t) => t.path))
      })
    if (!isRemote && single)
      items.push(
        entry.isDir
          ? {
              label: '在资源管理器中显示',
              icon: ExternalLink,
              onClick: () => window.api.local.showInFolder(entry.path)
            }
          : {
              label: '用默认程序打开',
              icon: ExternalLink,
              onClick: () => window.api.local.open(entry.path)
            }
      )
    items.push('sep')
    if (!atDrives) {
      if (isRemote && single) {
        items.push({
          label: '修改权限 (chmod)…',
          icon: Shield,
          onClick: () => setChmodEntry(entry)
        })
      }
      items.push({ label: '重命名', icon: Pencil, disabled: !single, onClick: () => void rename(entry) })
      items.push({
        label: '复制路径',
        icon: Copy,
        onClick: () => navigator.clipboard.writeText(targets.map((t) => t.path).join('\n'))
      })
      items.push('sep')
      items.push({
        label: `删除${targets.length > 1 ? ` ${targets.length} 项` : ''}`,
        icon: Trash2,
        danger: true,
        onClick: () => void remove(targets)
      })
    }
    openMenu(e, items)
  }

  const blankMenu = (e: React.MouseEvent): void => {
    setSelected(new Set())
    const items: MenuEntry[] = [
      { label: '刷新', icon: RotateCw, onClick: refresh },
      { label: '新建文件夹', icon: FolderPlus, disabled: atDrives, onClick: () => void mkdir() }
    ]
    if (!isRemote && path)
      items.push({
        label: '在资源管理器中打开',
        icon: ExternalLink,
        onClick: () => window.api.local.open(path)
      })
    if (isRemote && path)
      items.push({
        label: '在终端中进入此目录',
        icon: TerminalSquare,
        onClick: () => cdInTerminal(tabId, path)
      })
    if (path)
      items.push({
        label: '复制当前路径',
        icon: Copy,
        onClick: () => navigator.clipboard.writeText(path)
      })
    openMenu(e, items)
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return
    if (e.key === 'Enter' && selection[0]) open(selection[0])
    else if (e.key === 'Delete') void remove(selection)
    else if (e.key === 'F2' && selection.length === 1) void rename(selection[0])
    else if (e.key === 'F5') refresh()
    else if (e.key === 'Backspace' && parent !== null) setPath(parent)
    else if (e.key === 'a' && e.ctrlKey) setSelected(new Set(visible.map((x) => x.path)))
    else if (e.key === 'f' && e.ctrlKey) setFilterOpen(true)
    else return
    e.preventDefault()
  }

  const accepts = (e: React.DragEvent): boolean =>
    ready &&
    !atDrives &&
    (e.dataTransfer.types.includes(DRAG_MIME(other)) ||
      (isRemote && e.dataTransfer.types.includes('Files')))

  const onDragOver = (e: React.DragEvent, target: string): void => {
    if (!accepts(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    setDropTarget(target)
  }

  const onDrop = (e: React.DragEvent, dir: string): void => {
    setDropTarget(null)
    if (!accepts(e)) return
    e.preventDefault()
    e.stopPropagation()
    const internal = e.dataTransfer.getData(DRAG_MIME(other))
    const paths: string[] = internal
      ? JSON.parse(internal)
      : [...e.dataTransfer.files].map((f) => window.api.getPathForFile(f)).filter(Boolean)
    onReceive(paths, dir)
  }

  const onDragStart = (e: React.DragEvent, entry: FileEntry): void => {
    if (atDrives) return e.preventDefault()
    const paths = selected.has(entry.path) ? selection.map((s) => s.path) : [entry.path]
    if (!selected.has(entry.path)) setSelected(new Set([entry.path]))
    e.dataTransfer.setData(DRAG_MIME(kind), JSON.stringify(paths))
    e.dataTransfer.effectAllowed = 'copy'
  }

  const compact = paneWidth < 520
  const showTime = paneWidth >= 380
  const showPerm = isRemote && paneWidth >= 500
  const gridTemplateColumns = ['minmax(0,1fr)', '72px', showTime && '124px', showPerm && '86px']
    .filter(Boolean)
    .join(' ')
  const selectedSize = selection.reduce((sum, e) => sum + (e.isDir ? 0 : e.size), 0)
  const virtualStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
  const virtualEnd = Math.min(
    visible.length,
    Math.ceil((scrollTop + listHeight) / ROW_HEIGHT) + OVERSCAN
  )

  const header = (key: SortKey, label: string, align = ''): React.JSX.Element => (
    <button
      onClick={() => setSort((s) => ({ key, asc: s.key === key ? !s.asc : true }))}
      className={clsx('cursor-pointer truncate hover:text-fg', align, sort.key === key && 'text-fg')}
    >
      {label}
      {sort.key === key && (sort.asc ? ' ↑' : ' ↓')}
    </button>
  )

  const pathField = (
    <input
      value={atDrives ? '此电脑' : pathInput}
      disabled={!ready}
      onChange={(e) => setPathInput(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return
        const next = pathInput.trim()
        if (next === path) refresh()
        else setPath(next)
      }}
      onFocus={(e) => atDrives && (e.target.value = '')}
      spellCheck={false}
      title={path ?? undefined}
      className={clsx(
        'input h-7 min-w-0 rounded-md px-2 font-mono text-[12px]',
        compact ? 'w-full' : 'mx-1 flex-1'
      )}
    />
  )

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-pane={kind}
      className="surface relative flex min-w-0 flex-1 flex-col overflow-hidden outline-none"
    >
      <div className="shrink-0 border-b border-line">
        <div className="flex h-9 items-center gap-0.5 px-2">
          {isRemote ? (
            <span className="mr-1.5 flex max-w-[140px] shrink-0 items-center gap-1.5 rounded-md bg-fg/[0.05] px-2 py-0.5 text-[11px] text-dim">
              <Server size={11} />
              <span className="truncate">{title}</span>
            </span>
          ) : (
            <button
              title="切换磁盘或常用位置"
              onClick={(e) => void openPlaces(e.currentTarget)}
              className="mr-1.5 flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-fg/[0.05] px-2 text-[11px] text-dim transition hover:bg-fg/[0.1] hover:text-fg"
            >
              {atDrives ? <Monitor size={11} /> : <HardDrive size={11} />}
              {atDrives ? '此电脑' : (path?.match(/^[a-z]:/i)?.[0].toUpperCase() ?? title)}
              <ChevronDown size={11} />
            </button>
          )}
          <button
            title="上级目录 (Backspace)"
            disabled={parent === null || !ready}
            onClick={() => parent !== null && setPath(parent)}
            className="icon-btn disabled:opacity-30"
          >
            <ArrowUp size={14} />
          </button>
          <button
            title="刷新 (F5)"
            disabled={!ready}
            onClick={refresh}
            className="icon-btn disabled:opacity-30"
          >
            <RotateCw size={13} className={clsx(loading && 'animate-spin')} />
          </button>
          <button
            title="主目录"
            disabled={!ready}
            onClick={() =>
              api
                .home()
                .then(setPath)
                .catch((e) => toast(errorMessage(e), 'error'))
            }
            className="icon-btn disabled:opacity-30"
          >
            <Home size={13} />
          </button>
          {compact ? <span className="flex-1" /> : pathField}
          {isRemote && (
            <>
              <button
                title={
                  followTerm
                    ? `跟随终端目录中${remoteCwd ? ` (${remoteCwd})` : ''}`
                    : '跟随终端目录 (OSC 7)'
                }
                disabled={!ready}
                onClick={onToggleFollow}
                className={clsx('icon-btn disabled:opacity-30', followTerm && 'text-accent')}
              >
                <Link2 size={13} />
              </button>
              <button
                title="在终端中进入此目录 (cd)"
                disabled={!ready || !path}
                onClick={() => path && cdInTerminal(tabId, path)}
                className="icon-btn disabled:opacity-30"
              >
                <TerminalSquare size={13} />
              </button>
            </>
          )}
          <button
            title="过滤当前目录文件 (Ctrl+F)"
            disabled={!ready}
            onClick={() => {
              setFilterOpen((v) => !v)
              if (filterOpen) setFilterText('')
            }}
            className={clsx('icon-btn disabled:opacity-30', (filterOpen || filterText) && 'text-accent')}
          >
            <Search size={13} />
          </button>
          <button
            title="新建文件夹"
            disabled={!ready || atDrives}
            onClick={() => void mkdir()}
            className="icon-btn disabled:opacity-30"
          >
            <FolderPlus size={14} />
          </button>
          <button
            title={showHidden ? '隐藏隐藏文件' : '显示隐藏文件'}
            onClick={() => setShowHidden((v) => !v)}
            className={clsx('icon-btn', showHidden && 'text-accent')}
          >
            {showHidden ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
          <button
            title={sendLabel}
            disabled={!selection.length || atDrives}
            onClick={() => onSend(selection.map((s) => s.path))}
            className="icon-btn text-accent disabled:opacity-30"
          >
            <SendIcon size={14} />
          </button>
        </div>
        {compact && <div className="px-2 pb-2">{pathField}</div>}
        {filterOpen && (
          <div className="flex items-center gap-1.5 border-t border-line/60 bg-panel/30 px-2 py-1.5">
            <Search size={12} className="shrink-0 text-dim" />
            <input
              autoFocus
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setFilterText('')
                  setFilterOpen(false)
                }
              }}
              placeholder="输入文件名快速过滤…"
              className="min-w-0 flex-1 bg-transparent text-xs text-fg outline-none placeholder:text-dim/60"
            />
            {filterText && (
              <button
                onClick={() => setFilterText('')}
                className="icon-btn h-5 w-5"
                title="清空过滤"
              >
                <X size={11} />
              </button>
            )}
          </div>
        )}
      </div>

      <div
        style={{ gridTemplateColumns }}
        className="grid shrink-0 gap-3 border-b border-line bg-panel/40 px-3 py-1.5 text-[11px] text-dim"
      >
        {header('name', '名称', 'text-left')}
        {header('size', '大小', 'text-right')}
        {showTime && header('mtime', '修改时间', 'text-left')}
        {showPerm && <span>权限</span>}
      </div>

      <div
        ref={listRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onContextMenu={(e) => ready && blankMenu(e)}
        onMouseDown={(e) => e.target === e.currentTarget && setSelected(new Set())}
        onDragOver={(e) => path !== null && onDragOver(e, path)}
        onDragLeave={(e) =>
          !e.currentTarget.contains(e.relatedTarget as Node) && setDropTarget(null)
        }
        onDrop={(e) => path !== null && onDrop(e, path)}
        className={clsx(
          'relative min-h-0 flex-1 overflow-y-auto py-1 transition-shadow',
          dropTarget === path &&
            path !== null &&
            'bg-accent/[0.05] shadow-[inset_0_0_0_2px_var(--c-accent)]'
        )}
      >
        {!ready ? (
          <Placeholder icon={Server} text="连接建立后可浏览远程文件" />
        ) : error ? (
          <Placeholder icon={FolderInput} text={error} error />
        ) : (
          <div style={{ height: visible.length * ROW_HEIGHT, position: 'relative' }}>
            <div style={{ transform: `translateY(${virtualStart * ROW_HEIGHT}px)` }}>
              {visible.slice(virtualStart, virtualEnd).map((entry, offset) => {
                const index = virtualStart + offset
                return (
                  <div
                    key={entry.path}
                    draggable
                    onDragStart={(e) => onDragStart(e, entry)}
                    onDragOver={(e) => entry.isDir && onDragOver(e, entry.path)}
                    onDrop={(e) => entry.isDir && onDrop(e, entry.path)}
                    onMouseDown={(e) => {
                      if (e.button === 0) select(e, entry, index)
                    }}
                    onDoubleClick={() => open(entry)}
                    onContextMenu={(e) => rowMenu(e, entry)}
                    title={
                      showTime
                        ? undefined
                        : `${entry.name}\n${formatTime(entry.mtime)}${entry.permissions ? `  ${entry.permissions}` : ''}`
                    }
                    style={{ gridTemplateColumns }}
                    className={clsx(
                      'mx-1 grid h-7 cursor-default items-center gap-3 rounded-md px-2 text-[12.5px] transition-colors duration-100',
                      dropTarget === entry.path
                        ? 'bg-accent/20 ring-1 ring-accent'
                        : selected.has(entry.path)
                          ? 'bg-accent/15 text-fg'
                          : 'hover:bg-fg/[0.04]'
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <EntryIcon entry={entry} kind={kind} />
                      <span className={clsx('truncate', entry.name.startsWith('.') && 'opacity-60')}>
                        {entry.name}
                      </span>
                    </span>
                    <span className="text-right text-[11.5px] text-dim tabular-nums">
                      {entry.isDir ? '' : formatSize(entry.size)}
                    </span>
                    {showTime && (
                      <span className="truncate text-[11.5px] text-dim tabular-nums">
                        {formatTime(entry.mtime)}
                      </span>
                    )}
                    {showPerm && (
                      <span className="font-mono text-[11px] text-dim/80">{entry.permissions}</span>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
        {ready && !error && !loading && visible.length === 0 && path !== null && (
          <Placeholder
            icon={Folder}
            text={
              filterText
                ? `没有匹配「${filterText}」的项目`
                : isRemote
                  ? '空文件夹，可将本地文件拖到这里上传'
                  : '空文件夹'
            }
          />
        )}
      </div>

      <div className="flex h-6 shrink-0 items-center gap-3 border-t border-line px-3 text-[11px] text-dim">
        <span>{ready ? `${visible.length} 项` : ''}</span>
        {selection.length > 0 && (
          <span>
            已选 {selection.length} 项{selectedSize ? ` · ${formatSize(selectedSize)}` : ''}
          </span>
        )}
      </div>

      {chmodEntry && (
        <ChmodModal
          entry={chmodEntry}
          onClose={() => setChmodEntry(null)}
          onApply={async (mode, recursive) => {
            try {
              await window.api.sftp.chmod(tabId, chmodEntry.path, mode, recursive)
              toast(`已更新权限：${chmodEntry.name} (${mode.toString(8).padStart(3, '0')})`, 'success')
              setChmodEntry(null)
              refresh()
            } catch (e) {
              toast(`修改权限失败：${errorMessage(e)}`, 'error')
            }
          }}
        />
      )}

      {previewState && (
        <PreviewModal
          entry={previewState.entry}
          data={previewState.data}
          onEdit={() => {
            const target = previewState.entry
            setPreviewState(null)
            void editRemote(target)
          }}
          onClose={() => setPreviewState(null)}
        />
      )}
    </div>
  )
}

function ChmodModal({
  entry,
  onClose,
  onApply
}: {
  entry: FileEntry
  onClose: () => void
  onApply: (mode: number, recursive: boolean) => Promise<void>
}): React.JSX.Element {
  const initialMode = entry.mode ?? (entry.isDir ? 0o755 : 0o644)
  const [mode, setMode] = useState(initialMode)
  const [octal, setOctal] = useState(initialMode.toString(8).padStart(3, '0'))
  const [recursive, setRecursive] = useState(false)
  const [busy, setBusy] = useState(false)

  const toggleBit = (bit: number): void => {
    const next = mode ^ bit
    setMode(next)
    setOctal(next.toString(8).padStart(3, '0'))
  }

  const onOctalChange = (val: string): void => {
    const cleaned = val.replace(/[^0-7]/g, '').slice(0, 4)
    setOctal(cleaned)
    if (cleaned) setMode(parseInt(cleaned, 8))
  }

  const groups = [
    { label: '所有者 (User)', bits: [0o400, 0o200, 0o100] },
    { label: '所属组 (Group)', bits: [0o040, 0o020, 0o010] },
    { label: '其他人 (Other)', bits: [0o004, 0o002, 0o001] }
  ]

  return (
    <div
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-[58] grid place-items-center bg-black/50 backdrop-blur-sm"
    >
      <div className="w-[380px] rounded-2xl border border-line bg-card/95 p-5 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center gap-2.5">
          <Shield size={16} className="text-accent" />
          <h3 className="truncate text-[14.5px] font-medium">修改权限 · {entry.name}</h3>
          <button onClick={onClose} className="icon-btn ml-auto">
            <X size={15} />
          </button>
        </div>

        <div className="mt-4 space-y-2">
          <div className="grid grid-cols-[1fr_44px_44px_44px] items-center px-1 text-[11px] text-dim">
            <span>角色</span>
            <span className="text-center">读取</span>
            <span className="text-center">写入</span>
            <span className="text-center">执行</span>
          </div>
          {groups.map((g) => (
            <div
              key={g.label}
              className="grid grid-cols-[1fr_44px_44px_44px] items-center rounded-lg bg-panel/45 px-2.5 py-2 text-xs"
            >
              <span className="text-fg/90">{g.label}</span>
              {g.bits.map((bit) => (
                <label key={bit} className="flex cursor-pointer justify-center">
                  <input
                    type="checkbox"
                    checked={Boolean(mode & bit)}
                    onChange={() => toggleBit(bit)}
                    className="accent-[var(--c-accent)]"
                  />
                </label>
              ))}
            </div>
          ))}
        </div>

        <div className="mt-4 flex items-center gap-3">
          <span className="text-xs text-dim">八进制权限值</span>
          <input
            value={octal}
            onChange={(e) => onOctalChange(e.target.value)}
            className="input h-8 w-24 font-mono text-xs"
          />
        </div>

        {entry.isDir && (
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-dim">
            <input
              type="checkbox"
              checked={recursive}
              onChange={(e) => setRecursive(e.target.checked)}
              className="accent-[var(--c-accent)]"
            />
            递归应用到子目录及所有文件 (-R)
          </label>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="btn btn-ghost h-8 text-xs">
            取消
          </button>
          <button
            disabled={busy || !octal}
            onClick={async () => {
              setBusy(true)
              await onApply(mode, recursive)
              setBusy(false)
            }}
            className="btn btn-primary h-8 text-xs"
          >
            应用权限
          </button>
        </div>
      </div>
    </div>
  )
}

function PreviewModal({
  entry,
  data,
  onEdit,
  onClose
}: {
  entry: FileEntry
  data: FilePreviewResult
  onEdit: () => void
  onClose: () => void
}): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        className="fixed inset-0 z-[58] grid place-items-center bg-black/55 backdrop-blur-sm"
      >
        <motion.div
          initial={{ scale: 0.96, y: 10 }}
          animate={{ scale: 1, y: 0 }}
          className="flex h-[min(78vh,680px)] w-[min(820px,90vw)] flex-col overflow-hidden rounded-2xl border border-line bg-card/95 shadow-2xl backdrop-blur-xl"
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-line px-5 py-3">
            <FileSearch size={15} className="text-accent" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13.5px] font-medium">{entry.name}</div>
              <div className="truncate font-mono text-[11px] text-dim">
                {entry.path} · {formatSize(data.size)}
                {data.kind === 'text' && data.truncated ? ' · 仅显示前 512 KB' : ''}
              </div>
            </div>
            {data.kind === 'text' && (
              <button
                onClick={() => {
                  navigator.clipboard.writeText(data.content)
                  toast('已复制文件内容', 'success')
                }}
                className="btn btn-ghost h-7 px-2.5 text-xs"
              >
                <Copy size={12} />
                复制
              </button>
            )}
            <button onClick={onEdit} className="btn btn-primary h-7 px-2.5 text-xs">
              <FilePen size={12} />
              本地编辑
            </button>
            <button onClick={onClose} className="icon-btn">
              <X size={15} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto bg-term/80 p-4 select-text">
            {data.kind === 'image' ? (
              <div className="grid min-h-full place-items-center">
                <img
                  src={data.dataUrl}
                  alt={entry.name}
                  className="max-h-full max-w-full rounded-lg border border-line object-contain"
                />
              </div>
            ) : (
              <pre className="font-mono text-[12px] leading-relaxed break-pre-wrap whitespace-pre-wrap text-fg/90">
                {data.content}
              </pre>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}

function Placeholder({
  icon: Icon,
  text,
  error
}: {
  icon: typeof File
  text: string
  error?: boolean
}): React.JSX.Element {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
      <Icon size={22} className={error ? 'text-err/80' : 'text-dim/50'} />
      <span className={clsx('text-xs', error ? 'text-err/90' : 'text-dim/70')}>{text}</span>
    </div>
  )
}
