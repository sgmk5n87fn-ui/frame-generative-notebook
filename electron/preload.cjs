const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('frameDesktop', {
  isDesktop: true,
  openLibrary: () => ipcRenderer.invoke('frame:open-library'),
});
