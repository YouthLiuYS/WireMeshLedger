import { existsSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, screen, session, shell } from 'electron';
import { fileURLToPath } from 'node:url';
import { registerUpdates, releaseRepository } from './updates.mjs';

const appName = '丝网账本';
const scheme = 'wiremesh-ledger';
const homeUrl = `${scheme}://app/`;
const updatePreload = fileURLToPath(new URL('./updates-preload.cjs', import.meta.url));
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/domain.js', ['domain.js', 'text/javascript; charset=utf-8']],
  ['/storage.js', ['storage.js', 'text/javascript; charset=utf-8']],
  ['/icons.js', ['icons.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/assets/icon-192.png', ['assets/icon-192.png', 'image/png']],
  ['/assets/mesh.webp', ['assets/mesh.webp', 'image/webp']],
]);
const contentPolicy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
let mainWindow;

app.setName(appName);
if (process.platform === 'win32') app.setAppUserModelId('com.wiremesh.ledger');
app.commandLine.appendSwitch('disable-background-networking');
protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function setDataDirectory() {
  const profile = app.commandLine.getSwitchValue('user-data-dir');
  const dataDirectory = profile ? resolve(profile) : join(app.getPath('appData'), 'Wiremesh Ledger');
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  app.setPath('userData', dataDirectory);
}

function registerAssets() {
  const bundledAssets = join(app.getAppPath(), 'public');
  const assetDirectory = existsSync(join(bundledAssets, 'index.html')) ? bundledAssets : resolve(app.getAppPath(), '..', 'public');
  protocol.handle(scheme, async request => {
    const url = new URL(request.url);
    const asset = url.host === 'app' && assets.get(url.pathname);
    if (!asset) return new Response(null, { status: 404 });
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    const [file, type] = asset;
    const bytes = await readFile(join(assetDirectory, file));
    const content = file === 'index.html'
      ? bytes.toString('utf8').replace('data-mode="local"', 'data-mode="local" data-desktop="true"')
        .replace(/^[ \t]*<link rel="(?:manifest|apple-touch-icon)"[^>]+>\r?\n/gm, '')
      : bytes;
    return new Response(request.method === 'HEAD' ? null : content, {
      headers: {
        'Content-Type': type,
        'Content-Security-Policy': contentPolicy,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  });
}

function configureSession() {
  const ledgerSession = session.defaultSession;
  ledgerSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ledgerSession.setPermissionCheckHandler(() => false);
  ledgerSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_request, callback) => callback({ cancel: true }));
  ledgerSession.on('will-download', (event, item, contents) => {
    if (contents !== mainWindow?.webContents) {
      event.preventDefault();
      return;
    }
    item.setSaveDialogOptions({ title: '保存账本文件', defaultPath: item.getFilename(), buttonLabel: '保存' });
  });
}

function installMenu() {
  const menu = [
    {
      label: appName,
      submenu: [
        { label: '关于丝网账本', role: 'about' },
        { label: '检查更新…', click: () => {
          void openUpdates().catch(() => dialog.showErrorBox('丝网账本更新', '暂时无法打开更新窗口。'));
        } },
        { type: 'separator' },
        { label: '退出丝网账本', role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' }, { label: '重做', role: 'redo' }, { type: 'separator' },
        { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' },
      ],
    },
    {
      label: '显示',
      submenu: [
        { label: '放大', role: 'zoomIn' }, { label: '缩小', role: 'zoomOut' }, { label: '还原大小', role: 'resetZoom' },
        { type: 'separator' }, { label: '切换全屏', role: 'togglefullscreen' },
      ],
    },
    { label: '窗口', submenu: [{ label: '最小化', role: 'minimize' }, { label: '关闭窗口', role: 'close' }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
}

async function openWindow() {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  const available = screen.getPrimaryDisplay().workAreaSize;
  const window = new BrowserWindow({
    title: appName,
    icon: process.platform === 'win32'
      ? (app.isPackaged ? join(process.resourcesPath, 'wiremesh-ledger.ico') : fileURLToPath(new URL('./assets/wiremesh-ledger.ico', import.meta.url)))
      : undefined,
    width: Math.min(1200, available.width),
    height: Math.min(860, available.height),
    minWidth: Math.min(360, available.width),
    minHeight: Math.min(480, available.height),
    backgroundColor: '#eff3f1',
    show: false,
    webPreferences: {
      preload: updatePreload, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, devTools: !app.isPackaged,
    },
  });
  mainWindow = window;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== homeUrl) event.preventDefault();
  });
  window.once('ready-to-show', () => window.show());
  window.once('closed', () => { mainWindow = undefined; });
  await window.loadURL(homeUrl);
}

async function openUpdates() {
  await openWindow();
  mainWindow?.webContents.send('ledger-update:open');
}

function reportStartupError(error) {
  console.error(error);
  dialog.showErrorBox('无法打开丝网账本', '请确认本机存储空间和访问权限后，再次打开丝网账本。');
  app.quit();
}

try {
  setDataDirectory();
  if (!app.requestSingleInstanceLock()) app.quit();
  else {
    app.whenReady().then(async () => {
      registerAssets();
      configureSession();
      const updates = registerUpdates({ app, ipcMain, safeStorage, shell, getWindow: () => mainWindow, homeUrl, repository: releaseRepository });
      installMenu();
      await openWindow();
      if (await updates.readResult() === 'failed') {
        void dialog.showMessageBox(mainWindow, {
          type: 'warning', title: '丝网账本更新', message: '更新未完成，请在软件中重新检查更新。',
        });
      }
      app.on('activate', () => { void openWindow().catch(reportStartupError); });
    }).catch(reportStartupError);
    app.on('second-instance', () => {
      if (app.isReady()) void openWindow().catch(reportStartupError);
    });
    app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  }
} catch (error) { reportStartupError(error); }
