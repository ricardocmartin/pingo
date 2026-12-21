const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pingo', {
  setExpanded: (expanded) => ipcRenderer.invoke('pingo:set-expanded', expanded),
})
