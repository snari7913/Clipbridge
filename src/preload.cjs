const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('clipBridge', {
  getDeviceInfo: () => ipcRenderer.invoke('device:info'),
  getConfig: () => ipcRenderer.invoke('app:get-config'),
  openAuthBrowser: (url) => ipcRenderer.invoke('auth:open-browser', url),
  onAuthCallback: (callback) => {
    const listener = (_event, url) => callback(url);
    ipcRenderer.on('auth:callback', listener);
    return () => ipcRenderer.removeListener('auth:callback', listener);
  },
  setSync: (enabled) => ipcRenderer.invoke('clipboard:set-sync', enabled),
  applyRemoteText: (text) => ipcRenderer.invoke('clipboard:apply-remote', text),
  onLocalClipboard: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('clipboard:local-change', listener);
    return () => ipcRenderer.removeListener('clipboard:local-change', listener);
  },
});
