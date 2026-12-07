/**
 * ABS POS: the offline point of sale. Everything lives on this computer, in the app's own folder
 * (%APPDATA%\ABS POS on Windows): the database, automatic backups and a log for support.
 */
const { app, BrowserWindow, ipcMain, protocol, Menu, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { openDatabase } = require('./db');
const { getMachineId } = require('./machine');
const { machineCodeFor } = require('./licence');
// The licence key is kept out of git; without it the app cannot check codes (see README).
let secret = null;
try {
  secret = require('./licence-secret');
} catch {
  secret = null;
}
const { createApi } = require('./api');
const backup = require('./backup');
const products = require('./services/products');

const DEV_URL = process.env.ABS_POS_DEV_URL || '';
const HOUR_MS = 60 * 60 * 1000;

// Tests (and support) can point the app at another folder so real records are never touched.
if (process.env.ABS_POS_DATA_DIR) app.setPath('userData', process.env.ABS_POS_DATA_DIR);

protocol.registerSchemesAsPrivileged([
  { scheme: 'absimg', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let mainWindow = null;
let db = null;
let api = null;
let restarting = false;

const dataDir = () => app.getPath('userData');
const dbFile = () => path.join(dataDir(), 'abs-pos.db');
const backupsDir = () => path.join(dataDir(), 'backups');
const logFile = () => path.join(dataDir(), 'abs-pos.log');

/** A short log in the app folder, for when a shop calls support. */
function log(message, error) {
  const line = `${new Date().toISOString()} ${message}${error ? `: ${error.stack || error.message || error}` : ''}\n`;
  if (!app.isPackaged) process.stderr.write(line);
  try {
    const file = logFile();
    if (fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, line);
  } catch {
    // Nowhere else to write it.
  }
}

function createWindow() {
  const icon = path.join(__dirname, '..', 'resources', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    title: 'ABS POS',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    ...(fs.existsSync(icon) ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
  });
  // The app never opens web pages or other windows.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!(DEV_URL ? url.startsWith(DEV_URL) : url.startsWith('file://'))) event.preventDefault();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  if (DEV_URL) mainWindow.loadURL(DEV_URL);
  else mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

function setMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  // On a Mac, copy and paste need an Edit menu (used while developing).
  const template = [{ role: 'appMenu' }, { role: 'editMenu' }];
  if (!app.isPackaged) template.push({ role: 'viewMenu' });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function serveProductImages() {
  protocol.handle('absimg', (request) => {
    const url = new URL(request.url);
    const id = url.pathname.replace(/^\//, '');
    const image = url.hostname === 'product' && db ? products.getImage(db, id) : null;
    if (!image) return new Response(null, { status: 404 });
    return new Response(image.data, { headers: { 'content-type': image.mime, 'cache-control': 'max-age=31536000, immutable' } });
  });
}

/** Swaps in a backup's records, then starts the app again. */
async function restartWithBackup(file) {
  restarting = true;
  db.close();
  try {
    backup.restoreFrom(file, { dbFile: dbFile(), backupsDir: backupsDir() });
  } catch (error) {
    db = openDatabase(dbFile());
    restarting = false;
    throw error;
  }
  log(`Restored backup ${path.basename(file)}`);
  app.relaunch();
  app.exit(0);
}

function start() {
  if (!secret) {
    dialog.showErrorBox('ABS POS is missing its licence key', 'This copy was built without electron/licence-secret.js.\n\nCall ABS support on 055 515 5972.');
    app.exit(1);
    return;
  }
  fs.mkdirSync(dataDir(), { recursive: true });
  try {
    db = openDatabase(dbFile());
  } catch (error) {
    log('Database did not open', error);
    dialog.showErrorBox('ABS POS could not open its records', `${error.message}\n\nCall ABS support on 055 515 5972.`);
    app.exit(1);
    return;
  }
  const machineCode = machineCodeFor(getMachineId(dataDir()));
  api = createApi({
    db,
    dbFile: dbFile(),
    backupsDir: backupsDir(),
    machineCode,
    secret,
    version: app.getVersion(),
    getWindow: () => mainWindow,
    restartWithBackup,
    log,
  });

  ipcMain.handle('abs:call', (event, method, args) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return { ok: false, error: 'Not allowed.' };
    return api.handle(String(method), args);
  });

  serveProductImages();
  setMenu();
  createWindow();

  try {
    if (backup.needsDailyBackup(backupsDir())) backup.autoBackup(db, backupsDir(), 'daily');
  } catch (error) {
    log('Daily backup failed', error);
  }
}

if (!app.requestSingleInstanceLock()) {
  // ABS POS is already open: bring that window forward instead of opening a second copy.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.setAppUserModelId('com.africanbusinesssuite.pos');
  app.whenReady().then(start);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    if (!db || restarting) return;
    try {
      const newest = backup.listBackups(backupsDir())[0];
      if (!newest || Date.now() - new Date(newest.modifiedAt).getTime() > HOUR_MS) {
        backup.autoBackup(db, backupsDir(), 'closing');
      }
      db.close();
      db = null;
    } catch (error) {
      log('Closing backup failed', error);
    }
  });
}

process.on('uncaughtException', (error) => log('Uncaught error', error));
process.on('unhandledRejection', (error) => log('Unhandled promise', error));
