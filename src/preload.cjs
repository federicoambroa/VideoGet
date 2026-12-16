const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('videoget', {
  download: (url) => ipcRenderer.invoke('clip:download', url),
  cancel: () => ipcRenderer.invoke('clip:cancel'),
  exportClip: (options) => ipcRenderer.invoke('clip:export', options),
  progress: (listener) => ipcRenderer.on('clip:progress', (_event, state) => listener(state))
});
