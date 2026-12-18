const { app, BrowserWindow, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const path = require('node:path');
const fs = require('node:fs');

let backend;
let mainWindow;
let apiBaseUrl;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function startBackend(port) {
  const packagedBackend = path.join(process.resourcesPath, 'backend', 'netra-backend.exe');
  const dataDir = app.getPath('userData');
  const env = {
    ...process.env,
    NETRA_HOST: '127.0.0.1',
    NETRA_PORT: String(port),
    NETRA_DATA_DIR: dataDir,
    NETRA_ENV_FILE: path.join(dataDir, '.env'),
  };
  fs.mkdirSync(dataDir, { recursive: true });
  const logFd = fs.openSync(path.join(dataDir, 'backend.log'), 'a');

  if (app.isPackaged) {
    if (!fs.existsSync(packagedBackend)) {
      fs.closeSync(logFd);
      throw new Error(`NETRA backend is missing: ${packagedBackend}`);
    }
    backend = spawn(packagedBackend, [], { env, windowsHide: true, stdio: ['ignore', logFd, logFd] });
  } else {
    const projectRoot = path.resolve(__dirname, '..');
    const localVenv = path.join(projectRoot, '.venv', 'Scripts', 'python.exe');
    const python = fs.existsSync(localVenv) ? localVenv : (process.platform === 'win32' ? 'py' : 'python3');
    const args = python === 'py' ? ['-3', '-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', String(port)]
      : ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', String(port)];
    backend = spawn(python, args, {
      cwd: projectRoot,
      env: { ...env, PYTHONPATH: projectRoot },
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
    });
  }
  fs.closeSync(logFd);

  backend.once('error', (error) => console.error('NETRA backend failed to start:', error));
  return backend;
}

async function waitForBackend(port, child) {
  const healthUrl = `http://127.0.0.1:${port}/api/health`;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('NETRA backend stopped during startup.');
    try {
      const response = await fetch(healthUrl);
      if (response.ok) {
        const health = await response.json();
        if (health.service === 'NETRA Backend' && health.status === 'healthy') return;
      }
    } catch { /* The server is still starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error('NETRA backend did not become ready within 90 seconds.');
}

async function createWindow() {
  const port = await findFreePort();
  const child = startBackend(port);
  await waitForBackend(port, child);
  apiBaseUrl = `http://127.0.0.1:${port}/api`;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#0b1120',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: [`--netra-api-base-url=${apiBaseUrl}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) event.preventDefault();
  });

  const entry = app.isPackaged
    ? path.join(app.getAppPath(), 'frontend', 'dist', 'index.html')
    : path.resolve(__dirname, '..', 'frontend', 'dist', 'index.html');
  if (process.env.NETRA_DEV_URL) await mainWindow.loadURL(process.env.NETRA_DEV_URL);
  else await mainWindow.loadFile(entry);
}

app.whenReady().then(async () => {
  try {
    await createWindow();
  } catch (error) {
    dialog.showErrorBox('NETRA could not start', error.message);
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow().catch((error) => dialog.showErrorBox('NETRA could not start', error.message));
});

app.on('before-quit', () => {
  if (backend && backend.exitCode === null) backend.kill();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
