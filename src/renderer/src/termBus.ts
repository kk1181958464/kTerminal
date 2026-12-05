type DataHandler = (data: string) => void
type ClosedHandler = (reason?: string) => void

const dataHandlers = new Map<string, DataHandler>()
const closedHandlers = new Map<string, ClosedHandler>()
let attached = false

function ensureAttached(): void {
  if (attached) return
  attached = true
  window.api.ssh.onData((tabId, data) => {
    dataHandlers.get(tabId)?.(data)
  })
  window.api.ssh.onClosed((tabId, reason) => {
    closedHandlers.get(tabId)?.(reason)
  })
}

/** Single-listener O(1) router for terminal IPC channels (avoids O(N) fan-out across tabs). */
export function subscribeTerminal(
  tabId: string,
  onData: DataHandler,
  onClosed: ClosedHandler
): () => void {
  ensureAttached()
  dataHandlers.set(tabId, onData)
  closedHandlers.set(tabId, onClosed)
  return () => {
    if (dataHandlers.get(tabId) === onData) dataHandlers.delete(tabId)
    if (closedHandlers.get(tabId) === onClosed) closedHandlers.delete(tabId)
  }
}
