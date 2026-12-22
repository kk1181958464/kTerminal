export interface Snippet {
  id: string
  name: string
  group: string
  command: string
  /** When true, appends Enter (\r) immediately; otherwise pastes into the prompt for review. */
  sendEnter: boolean
}

export const defaultSnippets: Snippet[] = [
  { id: 'sys-disk', name: '磁盘占用', group: '系统排查', command: 'df -h', sendEnter: true },
  { id: 'sys-mem', name: '内存与负载', group: '系统排查', command: 'free -h && uptime', sendEnter: true },
  { id: 'sys-top-mem', name: '内存占用 Top 10', group: '系统排查', command: 'ps aux --sort=-%mem | head -n 11', sendEnter: true },
  { id: 'net-ports', name: '监听端口列表', group: '网络', command: 'ss -tulpn', sendEnter: true },
  { id: 'docker-ps', name: '运行中的容器', group: 'Docker', command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"', sendEnter: true },
  { id: 'docker-stats', name: '容器资源占用', group: 'Docker', command: 'docker stats --no-stream', sendEnter: true },
  { id: 'log-journal', name: '实时系统日志', group: '日志', command: 'journalctl -f -n 100', sendEnter: true },
  { id: 'dir-du', name: '当前目录体积排行', group: '系统排查', command: 'du -sh * 2>/dev/null | sort -hr | head -n 20', sendEnter: true }
]
