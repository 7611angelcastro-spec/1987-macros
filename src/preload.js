const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('init'),
  startRecording: () => ipcRenderer.invoke('rec:start'),
  stopRecording: () => ipcRenderer.invoke('rec:stop'),
  saveMacro: (m) => ipcRenderer.invoke('macro:save', m),
  updateMacro: (id, patch) => ipcRenderer.invoke('macro:update', id, patch),
  deleteMacro: (id) => ipcRenderer.invoke('macro:delete', id),
  getMacro: (id) => ipcRenderer.invoke('macro:get', id),
  selectMacro: (id) => ipcRenderer.invoke('macro:select', id),
  play: (id, opts) => ipcRenderer.invoke('play', id, opts),
  stop: () => ipcRenderer.invoke('stop'),
  setSettings: (p) => ipcRenderer.invoke('settings:set', p),
  captureKey: () => ipcRenderer.invoke('capture-key'),
  minimize: () => ipcRenderer.send('win:min'),
  close: () => ipcRenderer.send('win:close'),
  on: (ch, cb) => {
    const allowed = ['state', 'rec-event', 'recorded', 'play-progress']
    if (allowed.includes(ch)) ipcRenderer.on(ch, (_e, data) => cb(data))
  }
})
