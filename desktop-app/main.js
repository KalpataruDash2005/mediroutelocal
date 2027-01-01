const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const { execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const CONFIG_PATH = path.join(app.getPath('userData'), 'mediroute-config.json');

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return { serverUrl: '' };
  }
}

function writeConfig(next) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2));
}

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (/^10\./.test(host) || /^192\.168\./.test(host)) return true;
  const m = host.match(/^172\.(\d+)\./);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function validateAllowedUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol === 'https:') return parsed.origin;
  if (parsed.protocol === 'http:' && isPrivateOrLocalHost(parsed.hostname)) {
    return parsed.origin;
  }
  throw new Error('Only HTTPS URLs (or local/LAN HTTP URLs) are allowed.');
}

function getWindowsLocation() {
  return new Promise((resolve) => {
    const psScript = [
      'Add-Type -AssemblyName System.Device;',
      '$w = New-Object System.Device.Location.GeoCoordinateWatcher;',
      '$w.TryStart($false, [TimeSpan]::FromMilliseconds(3500)) | Out-Null;',
      '$c = $w.Position.Location;',
      'if (-not $c.IsUnknown) { Write-Output ($c.Latitude.ToString() + "," + $c.Longitude.ToString() + "," + $c.HorizontalAccuracy.ToString()) }',
      '$w.Stop();',
    ].join(' ');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 6000 },
      async (err, stdout) => {
        const line = String(stdout || '').trim();
        if (!err && line && line.includes(',')) {
          const [lat, lon, acc] = line.split(',').map(Number);
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            return resolve({ latitude: lat, longitude: lon, accuracy: Number.isFinite(acc) ? acc : 50, source: 'windows-gps' });
          }
        }
        try {
          const res = await fetch('https://ipapi.co/json/');
          const data = await res.json();
          if (Number.isFinite(data?.latitude) && Number.isFinite(data?.longitude)) {
            return resolve({ latitude: data.latitude, longitude: data.longitude, accuracy: 250, source: 'network-ip' });
          }
        } catch {
          // ignore
        }
        resolve(null);
      },
    );
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  const win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'MediRoute Captain',
    icon: iconPath,
    backgroundColor: '#f6f7f9',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith('file://')) {
      event.preventDefault();
    }
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

ipcMain.handle('mediroute:getConfig', () => readConfig());
ipcMain.handle('mediroute:saveServerUrl', (_e, url) => {
  const cleaned = validateAllowedUrl(url);
  const cfg = { ...readConfig(), serverUrl: cleaned };
  writeConfig(cfg);
  return cfg;
});
ipcMain.handle('mediroute:openExternal', async (_e, url) => {
  const parsed = new URL(String(url || '').trim());
  const baseOrigin = validateAllowedUrl(parsed.origin);
  const safeTarget = `${baseOrigin}${parsed.pathname}${parsed.search}${parsed.hash}`;
  await shell.openExternal(safeTarget);
  return true;
});
ipcMain.handle('mediroute:getSystemLocation', () => getWindowsLocation());

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'geolocation');
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
