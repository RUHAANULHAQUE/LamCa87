'use strict';

/*
 * Lamca desktop app: the Electron main process.
 *
 * It opens one window, serves the built app (the dist folder) from a private lamca://app
 * address, and saves everything as plain files in the user's data folder:
 *
 *   <userData>/data/workspace.json   your maps (Skills, Subjects, Resources, notes, time)
 *   <userData>/data/settings.json    the running timer
 *   <userData>/data/pdfs/            attached PDFs and their searchable text
 *   <userData>/data/backups/         a copy of the maps for each of the last 7 days
 *
 * electron/files.cjs reads and writes all of these, and lists every file.
 *
 * Nothing is sent over the network.
 */

const { app, BrowserWindow, Menu, ipcMain, net, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const files = require('./files.cjs');

const APP_ID = 'io.github.ruhaanulhaque.lamca';
const REPO_URL = 'https://github.com/RUHAANULHAQUE/project-lamca';
const RELEASES_URL = `${REPO_URL}/releases`;
const SCHEME = 'lamca';
const APP_ORIGIN = `${SCHEME}://app`;
const DIST_DIR = path.join(__dirname, '..', 'dist');
const IS_DEV = process.argv.includes('--dev');
const DEV_URL = 'http://localhost:3000';
const IS_MAC = process.platform === 'darwin';

// For tests and portable setups: keep all app data in another folder.
if (process.env.LAMCA_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.LAMCA_USER_DATA_DIR));
}

// Must run before the app is ready. A "standard" and "secure" scheme behaves like a normal
// website origin, so ES modules and the PDF worker work.
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let mainWindow = null;

// ---------- Files (see files.cjs) ----------

function dataDir() {
  return path.join(app.getPath('userData'), 'data');
}

function toBuffer(data) {
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new Error('Lamca: PDF data is missing.');
}

// ---------- Messages from the page ----------

function isTrustedSender(event) {
  const url = event.senderFrame?.url ?? '';
  return url.startsWith(`${APP_ORIGIN}/`) || (IS_DEV && url.startsWith(`${DEV_URL}/`));
}

/** Registers a request/response message that only Lamca's own page may send. */
function handle(channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event)) throw new Error('Lamca: refused a message from an unknown page.');
    return listener(...args);
  });
}

function registerMessages() {
  // Synchronous on purpose: the page needs the workspace before its first render.
  // Returns a typed load status so locked/unreadable files are never mistaken for a first run.
  ipcMain.on('workspace:load', (event) => {
    try {
      event.returnValue = isTrustedSender(event)
        ? files.loadWorkspaceStatus(dataDir())
        : { status: 'unreadable', error: 'Refused workspace load from an untrusted page.' };
    } catch (err) {
      console.error('Lamca: could not read workspace.json.', err);
      event.returnValue = {
        status: 'unreadable',
        code: err && typeof err.code === 'string' ? err.code : undefined,
        error: String(err && err.message ? err.message : err),
      };
    }
  });

  // The page could not use workspace.json: move it aside before anything can be saved over it.
  ipcMain.on('workspace:quarantine', (event) => {
    try {
      if (!isTrustedSender(event)) throw new Error('Lamca: refused a message from an unknown page.');
      event.returnValue = files.quarantineWorkspace(dataDir());
    } catch (err) {
      console.error('Lamca: could not move workspace.json aside.', err);
      event.returnValue = null;
    }
  });

  // Written synchronously so that two saves can never finish out of order.
  handle('workspace:save', (json) => {
    if (typeof json !== 'string') throw new Error('Lamca: workspace must be text.');
    files.writeFileAtomicSync(files.workspaceFile(dataDir()), json);
  });

  // Used while the window closes, when an async save could be cut off.
  ipcMain.on('workspace:save-sync', (event, json) => {
    try {
      if (!isTrustedSender(event)) throw new Error('Lamca: refused a message from an unknown page.');
      if (typeof json !== 'string') throw new Error('Lamca: workspace must be text.');
      files.writeFileAtomicSync(files.workspaceFile(dataDir()), json);
      event.returnValue = { ok: true };
    } catch (err) {
      event.returnValue = { ok: false, error: String(err && err.message ? err.message : err) };
    }
  });

  // Synchronous for the same reasons: needed before the first render, and kept while closing.
  ipcMain.on('settings:load', (event) => {
    try {
      event.returnValue = isTrustedSender(event) ? files.loadSettingsText(dataDir()) : null;
    } catch (err) {
      console.error('Lamca: could not read settings.json.', err);
      event.returnValue = null;
    }
  });

  ipcMain.on('settings:save', (event, json) => {
    try {
      if (!isTrustedSender(event)) throw new Error('Lamca: refused a message from an unknown page.');
      if (typeof json !== 'string') throw new Error('Lamca: settings must be text.');
      files.saveSettingsText(dataDir(), json);
      event.returnValue = { ok: true };
    } catch (err) {
      event.returnValue = { ok: false, error: String(err && err.message ? err.message : err) };
    }
  });

  handle('pdf:list', (tabId) => {
    if (tabId !== null && typeof tabId !== 'string') throw new Error('Lamca: invalid map id.');
    return files.listPdfs(dataDir(), tabId);
  });
  handle('pdf:save', (record, data) => files.savePdf(dataDir(), record, toBuffer(data)));
  handle('pdf:update-meta', (record) => files.updatePdfMeta(dataDir(), record));
  handle('pdf:read', (id) => files.readPdf(dataDir(), id));
  handle('pdf:text', (id) => files.readPdfText(dataDir(), id));
  handle('pdf:delete', (id) => files.deletePdf(dataDir(), id));
  handle('pdf:trash', (id) => files.trashPdf(dataDir(), id));
  handle('pdf:restore', (id) => files.restorePdf(dataDir(), id));
  handle('pdf:set-aside', (ids) => {
    if (!Array.isArray(ids)) throw new Error('Lamca: invalid PDF list.');
    return files.setAsidePdfs(dataDir(), ids);
  });

  handle('data:show-folder', () => openDataFolder());
}

async function openDataFolder() {
  fs.mkdirSync(dataDir(), { recursive: true });
  const problem = await shell.openPath(dataDir());
  if (problem) console.error(`Lamca: could not open the data folder: ${problem}`);
}

// ---------- Serving the app ----------

function registerAppProtocol() {
  const distRoot = path.resolve(DIST_DIR);
  protocol.handle(SCHEME, (request) => {
    let parsed;
    try {
      parsed = new URL(request.url);
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    const { host, pathname } = parsed;
    if (host !== 'app') return new Response('Not found', { status: 404 });
    let relativePath;
    try {
      relativePath = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html';
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    const filePath = path.resolve(distRoot, relativePath);
    if (!filePath.startsWith(distRoot + path.sep)) {
      return new Response('Not found', { status: 404 });
    }
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) return new Response('Not found', { status: 404 });
    } catch {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

function isAppUrl(url) {
  return url.startsWith(`${APP_ORIGIN}/`) || (IS_DEV && url.startsWith(`${DEV_URL}/`));
}

function isAllowedAuthPopupUrl(url) {
  if (!url || url === 'about:blank') return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'accounts.google.com' ||
      host === 'apis.google.com' ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.web.app')
    );
  } catch {
    return false;
  }
}

function openInBrowser(url) {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

// ---------- Window and menu ----------

function sendMenuCommand(command) {
  const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
  target?.webContents.send('menu:command', command);
}

function buildMenu() {
  const template = [
    ...(IS_MAC ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Import Map Pack…', click: () => sendMenuCommand('import-pack') },
        { label: 'Share This Map as a Map Pack…', click: () => sendMenuCommand('export-pack') },
        { type: 'separator' },
        { label: 'Back Up or Restore Maps…', click: () => sendMenuCommand('backup') },
        { label: 'Show Data Folder', click: () => void openDataFolder() },
        { type: 'separator' },
        IS_MAC ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        // Undo and Redo go to the page: it undoes typing inside a text box, and otherwise
        // undoes the last change to your maps.
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => sendMenuCommand('undo') },
        { label: 'Redo', accelerator: IS_MAC ? 'Shift+Cmd+Z' : 'Ctrl+Y', click: () => sendMenuCommand('redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged
          ? []
          : [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }]),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Show Tutorial', click: () => sendMenuCommand('tutorial') },
        // Lamca never checks for updates itself. This only opens the Releases page in the browser.
        {
          label: `Check for Updates (you have ${app.getVersion()})`,
          click: () => openInBrowser(RELEASES_URL),
        },
        { label: 'Lamca on GitHub', click: () => openInBrowser(REPO_URL) },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Lamca',
    backgroundColor: '#FBF8F1',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // macOS checks spelling on the computer itself. Elsewhere Electron would download
      // dictionaries from Google, and Lamca makes no network requests of its own.
      spellcheck: IS_MAC,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Allow scoped Google/Firebase OAuth sign-in popups for Community Hub; open all other links in the OS browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
          },
        },
      };
    }
    openInBrowser(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openInBrowser(url);
  });

  void mainWindow.loadURL(IS_DEV ? `${DEV_URL}/` : `${APP_ORIGIN}/index.html`);
}

// ---------- Start ----------

/** Safety copies of the workspace, and an empty PDF trash, before the page opens. */
function startupHousekeeping() {
  const dir = dataDir();
  for (const [what, run] of [
    ['keep a copy of your maps', () => files.keepCopyFromLastSession(dir)],
    ['write today\'s backup', () => files.writeDailyBackup(dir)],
    ['empty the PDF trash', () => files.emptyTrash(dir)],
  ]) {
    try {
      run();
    } catch (err) {
      console.error(`Lamca: could not ${what}.`, err);
    }
  }
}

if (!app.requestSingleInstanceLock()) {
  // Lamca is already open. Two copies writing the same files could lose changes.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
    // Allow microphone (audio-only media) strictly on Lamca's own origin for notebook Speech-to-Text; deny everything else.
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const originUrl = webContents?.getURL?.() ?? '';
      if (isAppUrl(originUrl) && (permission === 'media' || permission === 'microphone')) {
        const mediaTypes = details && Array.isArray(details.mediaTypes) ? details.mediaTypes : null;
        const audioOnly = !mediaTypes || mediaTypes.every((t) => t === 'audio');
        callback(audioOnly);
        return;
      }
      callback(false);
    });
    // Outside macOS, the spellchecker would download dictionaries from Google (see createWindow).
    // Turning it off is not enough: Chromium still fetches the dictionary for the system
    // language. Clearing the languages and pointing downloads at Lamca's own (empty) address
    // stops that request.
    session.defaultSession.setSpellCheckerEnabled(IS_MAC);
    if (!IS_MAC) {
      session.defaultSession.setSpellCheckerDictionaryDownloadURL(`${APP_ORIGIN}/no-dictionaries/`);
      session.defaultSession.setSpellCheckerLanguages([]);
    }
    registerAppProtocol();
    registerMessages();
    // Saving a backup, map pack or Markdown file: the Save dialog starts in Downloads, with a
    // sanitized filename safe on both Linux and Windows.
    session.defaultSession.on('will-download', (_event, item) => {
      const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
      const base = path
        .basename(String(item.getFilename() || 'lamca-export'))
        .replace(/[\x00-\x1f<>:"/\\|?*]+/g, '-');
      const trimmed = base.replace(/^[.\s]+|[.\s]+$/g, '') || 'lamca-export';
      const safeName = WINDOWS_RESERVED_RE.test(trimmed) ? `lamca-${trimmed}` : trimmed;
      const downloadsDir = path.resolve(app.getPath('downloads'));
      const candidatePath = path.resolve(downloadsDir, safeName);
      const safePath = candidatePath.startsWith(downloadsDir + path.sep)
        ? candidatePath
        : path.join(downloadsDir, 'lamca-export');
      item.setSaveDialogOptions({
        title: `Save ${safeName}`,
        defaultPath: safePath,
      });
    });
    startupHousekeeping();
    Menu.setApplicationMenu(buildMenu());
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // PDFs removed in this session waited in trash/ so undo could bring them back.
  app.on('will-quit', () => {
    try {
      files.emptyTrash(dataDir());
    } catch (err) {
      console.error('Lamca: could not empty the PDF trash.', err);
    }
  });

  app.on('window-all-closed', () => {
    if (!IS_MAC) app.quit();
  });
}
