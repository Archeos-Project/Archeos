// Archeos: desktop application. The studied file is read, never run.
const { app, BrowserWindow, ipcMain, protocol, dialog, shell, Menu, nativeTheme, session } = require('electron');
const fs = require('fs'),
  path = require('path'),
  openStore = require('./store.js');

const { HOME, FILES, TYPES, ALONE } = require('./files.js'),
  I18n = require('../src/i18n.js'),
  { t: tr } = I18n;

if (process.env.ARCHEOS_DATA) app.setPath('userData', path.resolve(process.env.ARCHEOS_DATA));
if (!app.requestSingleInstanceLock()) app.quit();
protocol.registerSchemesAsPrivileged([
  { scheme: 'archeos', privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

let win = null,
  store = null,
  presets = null;
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

function createWindow() {
  const file = path.join(app.getPath('userData'), 'window.json');
  let box = {};
  try {
    box = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    /* first opening */
  }
  win = new BrowserWindow({
    width: box.width || 1500,
    height: box.height || 950,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'Archeos',
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  if (box.maximized) win.maximize();
  // The tests of the interface run without a window appearing on the screen
  if (!process.env.ARCHEOS_HIDDEN) win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    try {
      fs.writeFileSync(file, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {
      /* harmless */
    }
  });
  win.on('closed', () => {
    win = null;
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Only reloading the page is allowed, to change the language
  win.webContents.on('will-navigate', e => {
    if (e.url !== win.webContents.getURL()) e.preventDefault();
  });
  // If the page crashes anyway, start it again: it reopens the project without the rule at fault
  let falls = [];
  win.webContents.on('render-process-gone', (e, { reason }) => {
    if (reason === 'clean-exit' || !win) return;
    falls = falls.filter(t => Date.now() - t < 60000).concat(Date.now());
    if (falls.length > 4) {
      dialog.showErrorBox('Archeos', tr('Archeos cannot reopen this project. Your work is saved.'));
      app.quit();
      return;
    }
    setTimeout(() => {
      if (win) win.loadURL('archeos://app/index.html');
    }, 200);
  });
  win.loadURL('archeos://app/index.html');
}

function setMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: tr('View'),
        submenu: [
          { role: 'zoomIn', label: tr('Zoom in'), accelerator: 'Ctrl+=' },
          { role: 'zoomOut', label: tr('Zoom out') },
          { role: 'resetZoom', label: tr('Actual size') },
          { role: 'togglefullscreen', label: tr('Full screen') },
          { type: 'separator' },
          { role: 'toggleDevTools', label: tr('Developer tools') }
        ]
      }
    ])
  );
}

// Only the page of the application can talk to the disk
const ours = e => e.senderFrame && e.senderFrame.url.startsWith('archeos://app/');
const handle = (name, fn) =>
  ipcMain.handle(name, (e, ...args) => {
    if (!ours(e)) throw new Error('Refused');
    return fn(...args);
  });

app.whenReady().then(() => {
  store = openStore(path.join(app.getPath('userData'), 'projects'));
  presets = openStore.openPresets(path.join(app.getPath('userData'), 'presets'));
  protocol.handle('archeos', q => {
    const u = new URL(q.url),
      f = u.pathname.slice(1);
    if (u.host !== 'app' || !FILES.has(f)) return new Response('', { status: 404 });
    return new Response(fs.readFileSync(path.join(HOME, f)), {
      headers: { 'Content-Type': TYPES[path.extname(f)] + '; charset=utf-8', 'Cache-Control': 'no-store', ...ALONE }
    });
  });
  session.defaultSession.setPermissionRequestHandler((w, p, done) => done(false));
  handle('list', () => store.list());
  handle('create', (state, bytes) => store.create(state, bytes));
  handle('load', id => store.load(id));
  handle('save', (id, what, text) => store.save(id, what, text));
  handle('remove', id => shell.trashItem(store.dir(id)));
  handle('presets', () => presets.list());
  handle('save-preset', (id, text) => presets.save(id, text));
  handle('remove-preset', id => shell.trashItem(presets.file(id)));
  handle('export', async (name, text) => {
    const r = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), path.basename(String(name)))
    });
    if (r.canceled) return null;
    await fs.promises.writeFile(r.filePath, text);
    return r.filePath;
  });
  ipcMain.on('save-sync', (e, id, what, text) => {
    try {
      if (ours(e)) store.saveSync(id, what, text);
      e.returnValue = true;
    } catch {
      e.returnValue = false;
    }
  });
  handle('open-folder', () => shell.openPath(store.root));
  // The page tells which language and theme were chosen; the menu and the window frame follow
  handle('lang', v => {
    I18n.set(v);
    setMenu();
  });
  handle('theme', v => {
    nativeTheme.themeSource = ['light', 'dark'].includes(v) ? v : 'system';
  });
  I18n.set(I18n.pick(app.getPreferredSystemLanguages()));
  setMenu();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
