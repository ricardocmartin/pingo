const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pingo', {
  getState: () => ipcRenderer.invoke('pingo:get-state'),
  setExpanded: (expanded) => ipcRenderer.invoke('pingo:set-expanded', expanded),
  setMuted: (muted) => ipcRenderer.invoke('pingo:set-muted', muted),
  setShortcut: (shortcut) => ipcRenderer.invoke('pingo:set-shortcut', shortcut),
  moveBy: (dx, dy) => ipcRenderer.invoke('pingo:move-by', { dx, dy }),
  resetPosition: () => ipcRenderer.invoke('pingo:reset-position'),
  onStateChange: (listener) => {
    if (typeof listener !== 'function') return () => {}
    const wrapped = (_event, state) => listener(state)
    ipcRenderer.on('pingo:state-changed', wrapped)
    return () => ipcRenderer.removeListener('pingo:state-changed', wrapped)
  },
  chat: {
    getState: () => ipcRenderer.invoke('pingo:chat-get-state'),
    updateConfig: (patch) => ipcRenderer.invoke('pingo:chat-update-config', patch),
    checkHealth: () => ipcRenderer.invoke('pingo:chat-check-health'),
    send: (payload) => ipcRenderer.invoke('pingo:chat-send', payload),
    cancel: (requestId) => ipcRenderer.invoke('pingo:chat-cancel', requestId),
    clearHistory: () => ipcRenderer.invoke('pingo:chat-clear-history'),
    onEvent: (listener) => {
      if (typeof listener !== 'function') return () => {}
      const wrapped = (_event, payload) => listener(payload)
      ipcRenderer.on('pingo:chat-event', wrapped)
      return () => ipcRenderer.removeListener('pingo:chat-event', wrapped)
    },
  },
})
