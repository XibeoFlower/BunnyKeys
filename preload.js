// BunnyKeys - preload: safe bridge between renderer and main process
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bunny', {
  // window controls (main window)
  winMin: () => ipcRenderer.send('win:min'),
  winMax: () => ipcRenderer.send('win:max'),
  winClose: () => ipcRenderer.send('win:close'),
  winTopmost: () => ipcRenderer.send('win:topmost'),

  // mini player
  miniToggle: () => ipcRenderer.send('mini:toggle'),
  miniClose: () => ipcRenderer.send('mini:close'),
  mainOpen: () => ipcRenderer.send('win:main-open'),

  // state sync
  updateState: (partial) => ipcRenderer.send('state:update', partial),
  getState: () => ipcRenderer.invoke('state:get'),

  // settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (partial) => ipcRenderer.send('settings:set', partial),

  // app info
  appInfo: () => ipcRenderer.invoke('app:info'),

  // files
  openMidiDialog: () => ipcRenderer.invoke('file:openMidi'),
  readMidi: (p) => ipcRenderer.invoke('file:readMidi', p),
  fetchMidi: (url) => ipcRenderer.invoke('net:fetchMidi', url),

  // key sending
  keyDown: (k) => ipcRenderer.send('key:down', k),
  keyUp: (k) => ipcRenderer.send('key:up', k),
  panic: () => ipcRenderer.send('key:panic'),
  probeKeys: () => ipcRenderer.invoke('key:probe'),

  // misc
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  // events from main
  on: (channel, fn) => {
    const ok = ['state:changed', 'settings:changed', 'hotkey', 'mini:closed', 'win:topmost', 'mini:command'];
    if (ok.includes(channel)) ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
});
