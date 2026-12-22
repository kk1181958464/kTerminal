import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { Api } from '../shared/types'

function listen<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as T))
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const api: Api = {
  sessions: {
    list: () => ipcRenderer.invoke('sessions:list'),
    save: (input) => ipcRenderer.invoke('sessions:save', input),
    remove: (id) => ipcRenderer.invoke('sessions:delete', id),
    touch: (id) => ipcRenderer.invoke('sessions:touch', id),
    importSshConfig: () => ipcRenderer.invoke('sessions:importSshConfig')
  },
  ssh: {
    connect: (tabId, sessionId, cols, rows, secret) =>
      ipcRenderer.invoke('ssh:connect', tabId, sessionId, cols, rows, secret),
    connectDirect: (tabId, target, cols, rows, secret) =>
      ipcRenderer.invoke('ssh:connectDirect', tabId, target, cols, rows, secret),
    write: (tabId, data) => ipcRenderer.send('ssh:write', tabId, data),
    resize: (tabId, cols, rows) => ipcRenderer.send('ssh:resize', tabId, cols, rows),
    close: (tabId) => ipcRenderer.send('ssh:close', tabId),
    onData: (cb) => listen('ssh:data', cb),
    onClosed: (cb) => listen('ssh:closed', cb),
    onVerifyHost: (cb) => listen('ssh:verifyHost', cb),
    replyVerifyHost: (id, accepted) => ipcRenderer.send('ssh:verifyHostReply', id, accepted)
  },
  knownHosts: {
    list: () => ipcRenderer.invoke('knownHosts:list'),
    remove: (hostKey) => ipcRenderer.invoke('knownHosts:remove', hostKey),
    clear: () => ipcRenderer.invoke('knownHosts:clear')
  },
  tunnels: {
    list: (tabId) => ipcRenderer.invoke('tunnels:list', tabId),
    start: (tabId, rule) => ipcRenderer.invoke('tunnels:start', tabId, rule),
    stop: (tabId, ruleId) => ipcRenderer.invoke('tunnels:stop', tabId, ruleId),
    onUpdate: (cb) => listen('tunnels:update', cb)
  },
  monitor: {
    sample: (tabId) => ipcRenderer.invoke('monitor:sample', tabId)
  },
  dialog: {
    openPrivateKey: () => ipcRenderer.invoke('dialog:openPrivateKey'),
    openDirectory: (defaultPath) => ipcRenderer.invoke('dialog:openDirectory', defaultPath)
  },
  update: {
    status: () => ipcRenderer.invoke('update:status'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.send('update:install'),
    openReleasePage: () => ipcRenderer.send('update:openReleasePage'),
    onStatus: (cb) => listen('update:status', cb)
  },
  local: {
    home: () => ipcRenderer.invoke('local:home'),
    places: () => ipcRenderer.invoke('local:places'),
    list: (dir) => ipcRenderer.invoke('local:list', dir),
    mkdir: (dir, name) => ipcRenderer.invoke('local:mkdir', dir, name),
    rename: (dir, from, to) => ipcRenderer.invoke('local:rename', dir, from, to),
    remove: (paths) => ipcRenderer.invoke('local:remove', paths),
    open: (path) => ipcRenderer.invoke('local:open', path),
    showInFolder: (path) => ipcRenderer.send('local:showInFolder', path)
  },
  sftp: {
    home: (tabId) => ipcRenderer.invoke('sftp:home', tabId),
    list: (tabId, dir) => ipcRenderer.invoke('sftp:list', tabId, dir),
    mkdir: (tabId, dir, name) => ipcRenderer.invoke('sftp:mkdir', tabId, dir, name),
    rename: (tabId, dir, from, to) => ipcRenderer.invoke('sftp:rename', tabId, dir, from, to),
    remove: (tabId, entries) => ipcRenderer.invoke('sftp:remove', tabId, entries),
    chmod: (tabId, path, mode, recursive) => ipcRenderer.invoke('sftp:chmod', tabId, path, mode, recursive),
    preview: (tabId, path) => ipcRenderer.invoke('sftp:preview', tabId, path)
  },
  transfer: {
    checkConflicts: (req) => ipcRenderer.invoke('transfer:checkConflicts', req),
    start: (req) => ipcRenderer.invoke('transfer:start', req),
    cancel: (id) => ipcRenderer.send('transfer:cancel', id),
    retry: (id) => ipcRenderer.send('transfer:retry', id),
    clear: () => ipcRenderer.invoke('transfer:clear'),
    onUpdate: (cb) => listen('transfer:update', cb)
  },
  edit: {
    open: (tabId, remotePath) => ipcRenderer.invoke('edit:open', tabId, remotePath),
    getEditor: () => ipcRenderer.invoke('edit:getEditor'),
    chooseEditor: () => ipcRenderer.invoke('edit:chooseEditor'),
    resetEditor: () => ipcRenderer.invoke('edit:resetEditor'),
    release: (tabId) => ipcRenderer.send('edit:release', tabId),
    onSynced: (cb) => listen('edit:synced', cb)
  },
  window: {
    setTheme: (background, symbol, material, solid) =>
      ipcRenderer.send('window:setTheme', background, symbol, material, solid),
    getCloseToTray: () => ipcRenderer.invoke('window:getCloseToTray'),
    setCloseToTray: (value) => ipcRenderer.send('window:setCloseToTray', value)
  },
  fonts: {
    list: () => ipcRenderer.invoke('fonts:list'),
    import: () => ipcRenderer.invoke('fonts:import'),
    read: (id) => ipcRenderer.invoke('fonts:read', id),
    remove: (id) => ipcRenderer.invoke('fonts:remove', id)
  },
  pty: {
    shells: () => ipcRenderer.invoke('pty:shells'),
    spawn: (tabId, shellId, cols, rows, cwd) => ipcRenderer.invoke('pty:spawn', tabId, shellId, cols, rows, cwd)
  },
  term: {
    clipboardHasImageOnly: () => ipcRenderer.invoke('clipboard:hasImageOnly'),
    stageClipboardImage: (tabId) => ipcRenderer.invoke('clipboard:stageImage', tabId),
    stageFiles: (tabId, paths) => ipcRenderer.invoke('term:stageFiles', tabId, paths),
    exportLog: (defaultName, content) => ipcRenderer.invoke('term:exportLog', defaultName, content),
    startRecording: (tabId, defaultName) => ipcRenderer.invoke('term:startRecording', tabId, defaultName),
    stopRecording: (tabId) => ipcRenderer.invoke('term:stopRecording', tabId)
  },
  config: {
    export: (settings) => ipcRenderer.invoke('config:export', settings),
    import: () => ipcRenderer.invoke('config:import')
  },
  appVersion: () => ipcRenderer.invoke('app:version'),
  getPathForFile: (file) => webUtils.getPathForFile(file)
}

const runtimeInfo = {
  process: {
    platform: process.platform,
    versions: process.versions
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', runtimeInfo)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = runtimeInfo
  // @ts-ignore (define in dts)
  window.api = api
}
