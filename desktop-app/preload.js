const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('medirouteDesktop', {
  getConfig: () => ipcRenderer.invoke('mediroute:getConfig'),
  saveServerUrl: (url) => ipcRenderer.invoke('mediroute:saveServerUrl', url),
  openExternal: (url) => ipcRenderer.invoke('mediroute:openExternal', url),
  getSystemLocation: () => ipcRenderer.invoke('mediroute:getSystemLocation'),
});
