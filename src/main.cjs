const { app, BrowserWindow, clipboard, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

let window;
let watching = false;
let lastText = '';
let lastRemoteText = '';
let watchTimer;
let pendingAuthUrl = null;

function getPersistentDeviceId() {
  const idPath = path.join(app.getPath('userData'), 'device-id');
  try {
    const saved = fs.readFileSync(idPath, 'utf8').trim();
    if (saved) return saved;
  } catch {}
  const id = crypto.randomUUID();
  fs.mkdirSync(path.dirname(idPath), { recursive: true });
  fs.writeFileSync(idPath, id, { mode: 0o600 });
  return id;
}

function getDeviceModel() {
  try {
    if (process.platform === 'darwin') {
      const output = execFileSync('system_profiler', ['SPHardwareDataType', '-detailLevel', 'mini'], {
        encoding: 'utf8', timeout: 4000,
      });
      return output.match(/Model Name:\s*(.+)/)?.[1]?.trim() || 'Mac';
    }
    if (process.platform === 'win32') {
      return execFileSync('powershell.exe', [
        '-NoProfile', '-Command',
        '(Get-CimInstance Win32_ComputerSystem).Model',
      ], { encoding: 'utf8', timeout: 4000 }).trim() || 'Windows PC';
    }
  } catch {}
  return process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'Windows PC' : os.type();
}

const protocol = 'clipbridge';
if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient(protocol, process.execPath, [path.resolve(process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient(protocol);
}

if (!app.requestSingleInstanceLock()) app.quit();

function getAuthUrl(argv) {
  return argv.find((value) => value.startsWith(`${protocol}://`)) || null;
}

function focusWindow() {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.moveTop();
  app.focus({ steal: true });
  window.focus();
}

function deliverAuthUrl(url) {
  if (!url) return;
  if (window && !window.isDestroyed()) {
    focusWindow();
    window.webContents.send('auth:callback', url);
  } else {
    pendingAuthUrl = url;
  }
}

app.on('second-instance', (_event, argv) => deliverAuthUrl(getAuthUrl(argv)));
app.on('open-url', (event, url) => {
  event.preventDefault();
  deliverAuthUrl(url);
});

function createWindow() {
  window = new BrowserWindow({
    width: 980,
    height: 680,
    minWidth: 760,
    minHeight: 680,
    backgroundColor: '#f4f6f3',
    title: 'Clipbridge',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  window.loadFile(path.join(__dirname, 'index.html'));
  window.webContents.once('did-finish-load', () => {
    focusWindow();
    if (pendingAuthUrl) {
      deliverAuthUrl(pendingAuthUrl);
      pendingAuthUrl = null;
    }
  });
}

function stopWatching() {
  watching = false;
  clearInterval(watchTimer);
  watchTimer = undefined;
}

function startWatching() {
  if (watching) return;
  watching = true;
  lastText = clipboard.readText();

  watchTimer = setInterval(() => {
    const text = clipboard.readText();
    if (!text || text === lastText) return;
    lastText = text;

    if (text === lastRemoteText) {
      lastRemoteText = '';
      return;
    }

    window?.webContents.send('clipboard:local-change', {
      text,
      createdAt: new Date().toISOString(),
    });
  }, 450);
}

ipcMain.handle('device:info', () => ({
  name: os.hostname(),
  platform: process.platform,
  model: getDeviceModel(),
  type: 'desktop',
  id: getPersistentDeviceId(),
}));

ipcMain.handle('app:get-config', () => {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
    return {
      supabaseUrl: String(config.supabaseUrl || ''),
      supabasePublishableKey: String(config.supabasePublishableKey || ''),
    };
  } catch {
    return { supabaseUrl: '', supabasePublishableKey: '' };
  }
});

ipcMain.handle('auth:open-browser', async (_event, url) => {
  if (typeof url !== 'string' || !url.startsWith('https://')) return { ok: false };
  await shell.openExternal(url);
  return { ok: true };
});

ipcMain.handle('clipboard:set-sync', (_event, enabled) => {
  if (enabled) startWatching();
  else stopWatching();
  return { enabled: watching };
});

ipcMain.handle('clipboard:apply-remote', (_event, text) => {
  if (typeof text !== 'string' || !text || text.length > 1_000_000) {
    return { ok: false };
  }
  lastRemoteText = text;
  lastText = text;
  clipboard.writeText(text);
  return { ok: true };
});

app.whenReady().then(() => {
  if (process.platform === 'darwin' && !app.isPackaged) {
    app.dock.setIcon(path.join(__dirname, '..', 'build', 'icon.png'));
  }
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else focusWindow();
  });
});

app.on('window-all-closed', () => {
  stopWatching();
  if (process.platform !== 'darwin') app.quit();
});
