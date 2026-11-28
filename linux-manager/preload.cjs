const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ohm', {
  snapshot: () => ipcRenderer.invoke('ohm:snapshot'),
  intent: () => ipcRenderer.invoke('ohm:intent'),
  install: (product) => ipcRenderer.invoke('ohm:install', product),
  launch: (product) => ipcRenderer.invoke('ohm:launch', product),
  openRelease: (product) => ipcRenderer.invoke('ohm:open-release', product),
  onProgress: (callback) => {
    const listener = (_event, message) => callback(message)
    ipcRenderer.on('ohm:progress', listener)
    return () => ipcRenderer.removeListener('ohm:progress', listener)
  },
})
