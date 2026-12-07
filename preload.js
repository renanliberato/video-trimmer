const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('videoCutter', {
  addFiles: () => ipcRenderer.invoke('add-files'),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (patch) => ipcRenderer.invoke('save-config', patch),
  registerPath: (filePath) => ipcRenderer.invoke('register-media', filePath),
  pathForFile: (file) => webUtils.getPathForFile(file),
  exportClips: (payload) => ipcRenderer.invoke('export-clips', payload),
  cancelExport: () => ipcRenderer.invoke('cancel-export'),
  revealPath: (target) => ipcRenderer.invoke('reveal', target),
  onExportProgress: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('export-progress', listener);
    return () => ipcRenderer.removeListener('export-progress', listener);
  }
});
