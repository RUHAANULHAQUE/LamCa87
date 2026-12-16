'use strict';

/*
 * Desktop Integration & Adversarial Stress Tests (Linux & Windows).
 *
 * Exercises electron/files.cjs, electron/main.cjs contracts, preload bridge contracts,
 * Windows antivirus file-lock (EBUSY/EPERM/EACCES) behavior, disk-full (ENOSPC),
 * read-only directories (EROFS/EACCES), path/filename safety, and custom protocol guards.
 *
 * NOTE: Several assertions intentionally FAIL when exposing confirmed defects in production code.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const files = require('./files.cjs');

const ROOT = path.resolve(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8');
const PRELOAD_SRC = fs.readFileSync(path.join(__dirname, 'preload.cjs'), 'utf8');
const DESKTOP_TS = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'desktop.ts'), 'utf8');

function tempDataDir(prefix = 'lamca-int-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeErr(code, msg = code) {
  const err = new Error(msg);
  err.code = code;
  return err;
}

const samplePdfRecord = (id, tabId = 't1', extra = {}) => ({
  id,
  tabId,
  resourceId: `res-${id}`,
  resource: 'Biology',
  fileName: `${id}.pdf`,
  sizeBytes: 12,
  pageCount: 1,
  searchablePageCount: 1,
  uploadedAt: '2026-12-14T12:00:00.000Z',
  ...extra,
});

// ---------------------------------------------------------------------------
// 1. Windows Antivirus Lock (EBUSY / EPERM / EACCES) in writeFileAtomicSync & writeFileAtomic
// ---------------------------------------------------------------------------

test('Windows lock: saveWorkspaceSync falls back to direct write even if temp file is also locked by AV on rmSync', () => {
  const dir = tempDataDir('win-ebusy-sync-');
  const wsPath = path.join(dir, 'workspace.json');
  fs.writeFileSync(wsPath, '{"old":1}');

  const origRenameSync = fs.renameSync;
  const origRmSync = fs.rmSync;
  try {
    // Simulate Windows Defender scanning the freshly written .tmp file:
    // both renameSync(temp, file) and rmSync(temp) fail with EBUSY.
    fs.renameSync = () => {
      throw makeErr('EBUSY', 'EBUSY: resource busy or locked, rename');
    };
    fs.rmSync = () => {
      throw makeErr('EBUSY', 'EBUSY: resource busy or locked, unlink');
    };

    // Expected: writeFileAtomicSync should catch rmSync error and still execute the BUSY_CODES direct-write fallback.
    files.writeFileAtomicSync(wsPath, '{"new":2}');
    assert.equal(fs.readFileSync(wsPath, 'utf8'), '{"new":2}');
  } finally {
    fs.renameSync = origRenameSync;
    fs.rmSync = origRmSync;
  }
});

test('Windows lock: async saveWorkspace falls back to direct write even if temp file is locked on rm', async () => {
  const dir = tempDataDir('win-ebusy-async-');
  const wsPath = path.join(dir, 'workspace.json');
  fs.writeFileSync(wsPath, '{"old":1}');

  const origRename = fs.promises.rename;
  const origRm = fs.promises.rm;
  try {
    fs.promises.rename = async () => {
      throw makeErr('EPERM', 'EPERM: operation not permitted, rename');
    };
    fs.promises.rm = async () => {
      throw makeErr('EPERM', 'EPERM: operation not permitted, unlink');
    };

    await files.writeFileAtomic(wsPath, '{"new":3}');
    assert.equal(fs.readFileSync(wsPath, 'utf8'), '{"new":3}');
  } finally {
    fs.promises.rename = origRename;
    fs.promises.rm = origRm;
  }
});

// ---------------------------------------------------------------------------
// 2. Transient Read Error (EACCES/EBUSY) vs First Run — Silent Data Overwrite Risk
// ---------------------------------------------------------------------------

test('Transient read error: loadWorkspaceText must distinguish EACCES/EBUSY from missing file (ENOENT)', () => {
  const dir = tempDataDir('transient-read-');
  const wsPath = path.join(dir, 'workspace.json');
  fs.writeFileSync(wsPath, '{"schemaVersion":5,"tabs":[{"id":"t1","name":"Keep Me"}]}');

  const origReadFileSync = fs.readFileSync;
  try {
    fs.readFileSync = (p, enc) => {
      if (p === wsPath) throw makeErr('EBUSY', 'EBUSY: file locked by antivirus');
      return origReadFileSync(p, enc);
    };
    // files.loadWorkspaceText throws on EBUSY, and main.cjs:80 catches ALL errors and returns null!
    // Check whether main.cjs distinguishes transient I/O errors from ENOENT instead of returning null.
    const loadHandlerBlock = MAIN_SRC.slice(
      MAIN_SRC.indexOf("ipcMain.on('workspace:load'"),
      MAIN_SRC.indexOf("ipcMain.on('workspace:quarantine'")
    );
    const returnsNullOnAnyError = /catch\s*\([^)]*\)\s*\{[\s\S]*?event\.returnValue\s*=\s*null/.test(loadHandlerBlock);
    assert.equal(
      returnsNullOnAnyError,
      false,
      'electron/main.cjs workspace:load catches transient EACCES/EBUSY errors and returns null, causing renderer to treat an existing workspace as a brand-new first run!'
    );
  } finally {
    fs.readFileSync = origReadFileSync;
  }
});

test('Damaged workspace in read-only folder does not crash loadWorkspaceText before signalling unreadable state', () => {
  const dir = tempDataDir('readonly-damaged-');
  const wsPath = path.join(dir, 'workspace.json');
  fs.writeFileSync(wsPath, '{corrupted json');

  const origRenameSync = fs.renameSync;
  try {
    fs.renameSync = () => {
      throw makeErr('EROFS', 'EROFS: read-only file system');
    };
    // If renameSync fails on a read-only filesystem, loadWorkspaceText throws unhandled -> main.cjs returns null!
    assert.doesNotThrow(
      () => files.loadWorkspaceText(dir),
      'loadWorkspaceText throws when renaming damaged workspace.json on read-only filesystem'
    );
  } finally {
    fs.renameSync = origRenameSync;
  }
});

// ---------------------------------------------------------------------------
// 3. Disk-Full (ENOSPC) Safety
// ---------------------------------------------------------------------------

test('ENOSPC during atomic saveWorkspace preserves existing workspace.json intact', async () => {
  const dir = tempDataDir('enospc-');
  const wsPath = path.join(dir, 'workspace.json');
  fs.writeFileSync(wsPath, '{"safe":true}');

  const origWriteFile = fs.promises.writeFile;
  try {
    fs.promises.writeFile = async () => {
      throw makeErr('ENOSPC', 'ENOSPC: no space left on device');
    };
    await assert.rejects(() => files.writeFileAtomic(wsPath, '{"safe":false}'), /ENOSPC/);
    assert.equal(fs.readFileSync(wsPath, 'utf8'), '{"safe":true}');
  } finally {
    fs.promises.writeFile = origWriteFile;
  }
});

// ---------------------------------------------------------------------------
// 4. Legacy PDF Split Untrusted record.id Overwrite Vulnerability
// ---------------------------------------------------------------------------

test('listPdfs legacy split must NOT let a tampered record.id overwrite another PDF metadata/text file', async () => {
  const dir = tempDataDir('pdf-id-hijack-');
  const pdfsDir = path.join(dir, 'pdfs');
  fs.mkdirSync(pdfsDir, { recursive: true });

  // Victim PDF already stored cleanly
  await files.savePdf(
    dir,
    { ...samplePdfRecord('victim', 't1'), pages: [{ pageNumber: 1, text: 'original victim text' }] },
    Buffer.from('%PDF-1.4 victim')
  );

  // Attacker/corrupted legacy JSON file named "attacker.json" whose internal record.id claims to be "victim"
  fs.writeFileSync(
    path.join(pdfsDir, 'attacker.json'),
    JSON.stringify({
      ...samplePdfRecord('victim', 't1', { fileName: 'HIJACKED.pdf' }),
      pages: [{ pageNumber: 1, text: 'OVERWRITTEN BY ATTACKER' }],
    })
  );

  await files.listPdfs(dir, null);

  const victimText = await files.readPdfText(dir, 'victim');
  assert.equal(
    victimText[0]?.text,
    'original victim text',
    'listPdfs overwrote victim.text.json using untrusted record.id from attacker.json!'
  );
});

// ---------------------------------------------------------------------------
// 5. movePdf Order & Atomicity Bug (electron/files.cjs:288-300)
// ---------------------------------------------------------------------------

test('trashPdf moves .pdf binary BEFORE .json metadata so partial failure cannot leave orphan binary without metadata', async () => {
  const dir = tempDataDir('move-order-');
  await files.savePdf(dir, { ...samplePdfRecord('doc1', 't1'), pages: [{ pageNumber: 1, text: 'hi' }] }, Buffer.from('%PDF-1.4'));

  const movedOrder = [];
  const origRename = fs.promises.rename;
  try {
    fs.promises.rename = async (from, to) => {
      movedOrder.push(path.basename(from));
      return origRename(from, to);
    };
    await files.trashPdf(dir, 'doc1');
    // The comment at electron/files.cjs:290 explicitly says:
    // "Move the metadata file last: while it is still in the source folder, the PDF is still listed."
    // Check that doc1.json is actually moved LAST (not first!).
    assert.equal(
      movedOrder[movedOrder.length - 1],
      'doc1.json',
      `Expected doc1.json to be moved last, but move order was: ${movedOrder.join(' -> ')}`
    );
  } finally {
    fs.promises.rename = origRename;
  }
});

// ---------------------------------------------------------------------------
// 6. Desktop Shell Contracts (Linux & Windows)
// ---------------------------------------------------------------------------

test('Desktop Menu Command TypeScript contract includes "backup" sent by electron/main.cjs', () => {
  assert.ok(MAIN_SRC.includes("sendMenuCommand('backup')"), 'main.cjs sends backup menu command');
  const typeMatch = DESKTOP_TS.match(/export type DesktopMenuCommand\s*=\s*([^;]+);/);
  assert.ok(typeMatch, 'DesktopMenuCommand type exists in src/lib/desktop.ts');
  assert.ok(
    typeMatch[1].includes("'backup'"),
    `DesktopMenuCommand (${typeMatch[1]}) omits 'backup' even though electron/main.cjs:205 sends it!`
  );
});

test('Electron Edit menu registers Windows/Linux Ctrl+Y Redo shortcut alongside Shift+CmdOrCtrl+Z', () => {
  const editRedoLine = MAIN_SRC.split('\n').find((l) => l.includes("label: 'Redo'")) || '';
  assert.ok(
    editRedoLine.includes('Ctrl+Y') || editRedoLine.includes('CmdOrCtrl+Y'),
    `Edit > Redo menu item (${editRedoLine.trim()}) only sets Shift+CmdOrCtrl+Z and omits Windows/Linux standard Ctrl+Y`
  );
});

test('Electron will-download handler sanitizes item.getFilename() against path traversal and Windows reserved names', () => {
  const dlBlock = MAIN_SRC.slice(MAIN_SRC.indexOf("on('will-download'"), MAIN_SRC.indexOf('return win;'));
  // Ensure it uses path.basename and guards against Windows reserved device names / invalid chars
  const sanitizesName = /path\.basename|replace\(/.test(dlBlock);
  assert.ok(
    sanitizesName,
    'electron/main.cjs will-download joins item.getFilename() directly with downloads dir without sanitizing separators or Windows reserved chars'
  );
});

test('Electron lamca://app protocol handler guards new URL() and checks file existence before net.fetch', () => {
  const protoBlock = MAIN_SRC.slice(
    MAIN_SRC.indexOf('function registerAppProtocol()'),
    MAIN_SRC.indexOf('function isAppUrl(')
  );
  const guardsNewUrl = /try\s*\{[^}]*new URL\(request\.url\)/.test(protoBlock);
  const checksExists = /existsSync|statSync|fs\.promises\.stat/.test(protoBlock);
  assert.ok(
    guardsNewUrl && checksExists,
    'registerAppProtocol does not wrap new URL() or check file existence (causing ERR_FILE_NOT_FOUND rejections for missing files and lamca://app/no-dictionaries/)'
  );
});

test('Preload bridge only exposes safe window.lamca methods without Node.js primitives', () => {
  assert.ok(PRELOAD_SRC.includes("contextBridge.exposeInMainWorld('lamca'"));
  assert.ok(!PRELOAD_SRC.includes('nodeIntegration'));
  assert.ok(!PRELOAD_SRC.includes('ipcRenderer.send(')); // only allowlisted specific channels
});
