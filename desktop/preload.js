const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('medirouteDesktop', {
  getConfig: () => ipcRenderer.invoke('mediroute:getConfig'),
  saveServerUrl: (url) => ipcRenderer.invoke('mediroute:saveServerUrl', url),
});
