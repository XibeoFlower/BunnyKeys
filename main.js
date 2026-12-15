// BunnyKeys - main process
// MIDI player for the Roblox piano: plays .mid files by typing QWERTY keys
// into your game. Cross-platform: Windows (SendInput), macOS (CGEvent), Linux (xdotool).
const { app, BrowserWindow, ipcMain, dialog, globalShortcut, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { KeySender } = require('./keysend');
const { store } = require('./store');

let mainWindow = null;
let miniWindow = null;
let keySender = null;
let registeredShortcuts = new Set();

// ---------- player state (shared main window <-> mini player) ----------
const state = {
  title: '',
  path: '',
  playing: false,
  pos: 0,
  dur: 0,
  speed: 1,
  volume: 0.8,
  upNext: '',
  loop: false,
};

let settings = Object.assign(
  {
    hotkeys: { play: 'F1', stop: 'F2', pause: 'F3', speedup: 'F4', slowdown: 'F5', panic: 'F6', mini: 'F8' },
    stayInWindow: true,
    topmost: false,
    autoPlay: false,
    fingerLimit: 11,
  },
  store.load()
);

function saveSettings() {
  store.save(settings);
}

// ---------- windows ----------
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    frame: false,
    backgroundColor: '#0b0b0e',
    show: false,
    title: 'BunnyKeys',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (keySender) keySender.panic();
    if (miniWindow) miniWindow.close();
  });
  if (settings.topmost) mainWindow.setAlwaysOnTop(true);
}

function createMiniWindow() {
  if (miniWindow) {
    miniWindow.show();
    miniWindow.focus();
    return;
  }
  miniWindow = new BrowserWindow({
    width: 420,
    height: 148,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: true,
    transparent: true,
    backgroundColor: '#00000000',
    title: 'BunnyKeys Mini',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  miniWindow.loadFile(path.join(__dirname, 'src', 'mini.html'));
  miniWindow.once('ready-to-show', () => miniWindow.show());
  miniWindow.on('closed', () => {
    miniWindow = null;
    if (mainWindow) mainWindow.webContents.send('mini:closed');
  });
}

function toggleMini() {
  if (miniWindow) miniWindow.close();
  else createMiniWindow();
}

function broadcast(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  if (miniWindow && !miniWindow.isDestroyed()) miniWindow.webContents.send(channel, payload);
}

// ---------- global hotkeys (work while the game is focused) ----------
function registerHotkeys() {
  for (const acc of registeredShortcuts) {
    try { globalShortcut.unregister(acc); } catch (e) { /* ignore */ }
  }
  registeredShortcuts.clear();
  if (!settings.stayInWindow) return;
  const hk = settings.hotkeys;
  const defs = [
    [hk.play, () => broadcast('hotkey', 'play')],
    [hk.pause, () => broadcast('hotkey', 'pause')],
    [hk.stop, () => broadcast('hotkey', 'stop')],
    [hk.speedup, () => broadcast('hotkey', 'speedup')],
    [hk.slowdown, () => broadcast('hotkey', 'slowdown')],
    [hk.panic, () => { if (keySender) keySender.panic(); broadcast('hotkey', 'panic'); }],
    [hk.mini, () => toggleMini()],
  ];
  for (const [acc, fn] of defs) {
    if (!acc) continue;
    try {
      if (globalShortcut.register(acc, fn)) registeredShortcuts.add(acc);
    } catch (e) { /* invalid accelerator */ }
  }
}

// ---------- app lifecycle ----------
app.whenReady().then(() => {
  keySender = new KeySender();
  createMainWindow();
  registerHotkeys();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (keySender) keySender.panic();
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (keySender) keySender.panic();
});

// ---------- IPC: window controls ----------
ipcMain.on('win:min', () => mainWindow && mainWindow.minimize());
ipcMain.on('win:max', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('win:close', () => mainWindow && mainWindow.close());
ipcMain.on('mini:toggle', () => toggleMini());
ipcMain.on('mini:close', () => miniWindow && miniWindow.close());
ipcMain.on('win:main-open', () => {
  if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
  else createMainWindow();
});
ipcMain.on('win:topmost', () => {
  if (!mainWindow) return;
  settings.topmost = !settings.topmost;
  mainWindow.setAlwaysOnTop(settings.topmost);
  saveSettings();
  broadcast('win:topmost', settings.topmost);
});

// ---------- IPC: state sync ----------
ipcMain.on('state:update', (_e, partial) => {
  if (partial && partial.__cmd) {
    const cmd = partial.__cmd;
    delete partial.__cmd;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('mini:command', { cmd, value: partial.value });
    }
    if (Object.keys(partial).length) Object.assign(state, partial);
    broadcast('state:changed', state);
    return;
  }
  Object.assign(state, partial || {});
  broadcast('state:changed', state);
});
ipcMain.handle('state:get', () => state);

// ---------- IPC: network (MIDI Hub import) ----------
ipcMain.handle('net:fetchMidi', async (_e, url) => {
  try {
    const resp = await fetch(url, { redirect: 'follow' });
    if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
    const ab = await resp.arrayBuffer();
    const u8 = new Uint8Array(ab);
    const isMidi = u8[0] === 0x4d && u8[1] === 0x54 && u8[2] === 0x68 && u8[3] === 0x64; // "MThd"
    if (!isMidi) return { ok: false, error: 'URL did not return a .mid file (direct link required)' };
    const name = decodeURIComponent((url.split('?')[0].split('#')[0].split('/').pop() || 'song.mid')).replace(/\.midi?$/i, '') + '.mid';
    return { ok: true, name, data: Buffer.from(u8) };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

// ---------- IPC: settings ----------
ipcMain.handle('settings:get', () => settings);
ipcMain.on('settings:set', (_e, partial) => {
  Object.assign(settings, partial || {});
  saveSettings();
  registerHotkeys();
  broadcast('settings:changed', settings);
});

// ---------- IPC: app info ----------
ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  backend: keySender ? keySender.describe() : 'none',
  shortOk: registeredShortcuts.size,
}));

// ---------- IPC: files ----------
ipcMain.handle('file:openMidi', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Open MIDI files',
    filters: [{ name: 'MIDI', extensions: ['mid', 'midi'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (res.canceled) return [];
  return res.filePaths.map((p) => ({ path: p, name: path.basename(p) }));
});

ipcMain.handle('file:readMidi', async (_e, filePath) => {
  try {
    const buf = fs.readFileSync(filePath);
    return { ok: true, name: path.basename(filePath), path: filePath, data: buf };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});

// ---------- IPC: key sending ----------
ipcMain.on('key:down', (_e, key) => keySender && keySender.press(key));
ipcMain.on('key:up', (_e, key) => keySender && keySender.release(key));
ipcMain.on('key:panic', () => keySender && keySender.panic());
ipcMain.handle('key:probe', () => (keySender ? keySender.probe() : { ok: false, backend: 'none' }));

// ---------- IPC: shell ----------
ipcMain.handle('shell:openExternal', (_e, url) => {
  if (/^https:\/\//.test(url)) return shell.openExternal(url);
  return false;
});
