const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  list: () => ipcRenderer.invoke('list'),
  create: (state, bytes) => ipcRenderer.invoke('create', state, bytes),
  load: id => ipcRenderer.invoke('load', id),
  save: (id, what, text) => ipcRenderer.invoke('save', id, what, text),
  saveSync: (id, what, text) => ipcRenderer.sendSync('save-sync', id, what, text),
  remove: id => ipcRenderer.invoke('remove', id),
  presets: () => ipcRenderer.invoke('presets'),
  savePreset: (id, text) => ipcRenderer.invoke('save-preset', id, text),
  removePreset: id => ipcRenderer.invoke('remove-preset', id),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  lang: v => ipcRenderer.invoke('lang', v),
  theme: v => ipcRenderer.invoke('theme', v),
  exportFile: (name, text) => ipcRenderer.invoke('export', name, text)
});
