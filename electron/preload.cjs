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
})
