'use strict';

/*
 * Lamca's files on disk. Plain Node.js with no Electron, so it can be tested on its own
 * (see files.test.cjs). Every function takes the data folder as its first argument.
 *
 *   <data>/workspace.json             your maps
 *   <data>/settings.json              the running timer
 *   <data>/workspace.previous.json    the maps as they were when Lamca last opened
 *   <data>/backups/workspace-<day>.json   one copy a day, the last 7 days
 *   <data>/pdfs/<id>.pdf              an attached PDF
 *   <data>/pdfs/<id>.json             its details (small, read at startup)
 *   <data>/pdfs/<id>.text.json        its searchable text, page by page (read when needed)
 *   <data>/pdfs/trash/                PDFs removed in this session, so undo can bring them back
 *   <data>/pdfs/orphaned/             PDFs whose Resource no longer exists, set aside, not deleted
 */

const fs = require('node:fs');
const path = require('node:path');

const PDF_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const BACKUP_DAYS_KEPT = 7;

// Windows can refuse to replace a file that another program (such as a virus scanner) has
// open. Then Lamca falls back to a plain write.
const BUSY_CODES = ['EPERM', 'EACCES', 'EBUSY'];
let tempCounter = 0;

function tempPathFor(file) {
  return `${file}.${process.pid}.${++tempCounter}.tmp`;
}

/** Writes a file so that a crash mid-write never leaves half a file behind. */
function writeFileAtomicSync(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = tempPathFor(file);
  fs.writeFileSync(temp, contents);
  try {
    fs.renameSync(temp, file);
  } catch (err) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Ignore locked temp cleanup failure so the Windows BUSY_CODES fallback still runs.
    }
    if (!BUSY_CODES.includes(err.code)) throw err;
    fs.writeFileSync(file, contents);
  }
}

/** Same as writeFileAtomicSync, without blocking the app while a large file is written. */
async function writeFileAtomic(file, contents) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const temp = tempPathFor(file);
  await fs.promises.writeFile(temp, contents);
  try {
    await fs.promises.rename(temp, file);
  } catch (err) {
    try {
      await fs.promises.rm(temp, { force: true });
    } catch {
      // Ignore locked temp cleanup failure so the Windows BUSY_CODES fallback still runs.
    }
    if (!BUSY_CODES.includes(err.code)) throw err;
    await fs.promises.writeFile(file, contents);
  }
}

function timestamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function localDay(date = new Date()) {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

// ---------- Workspace ----------

function workspaceFile(dataDir) {
  return path.join(dataDir, 'workspace.json');
}

function sleepSync(ms) {
  try {
    const sab = new SharedArrayBuffer(4);
    Atomics.wait(new Int32Array(sab), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Short synchronous retry wait fallback
    }
  }
}

/**
 * Reads workspace.json with brief retries on transient OS file locks (e.g. antivirus on Windows).
 * Returns a typed result distinguishing first-run missing files from locked/unreadable files.
 */
function loadWorkspaceStatus(dataDir, maxAttempts = 3, retryDelayMs = 60) {
  const file = workspaceFile(dataDir);
  let text;
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      text = fs.readFileSync(file, 'utf8');
      lastErr = null;
      break;
    } catch (err) {
      if (err && err.code === 'ENOENT') return { status: 'missing' };
      lastErr = err;
      if (err && BUSY_CODES.includes(err.code) && attempt + 1 < maxAttempts) {
        sleepSync(retryDelayMs * (attempt + 1));
        continue;
      }
      break;
    }
  }
  if (lastErr) {
    return {
      status: 'unreadable',
      code: typeof lastErr.code === 'string' ? lastErr.code : undefined,
      error: String(lastErr.message || lastErr),
    };
  }
  try {
    JSON.parse(text);
    return { status: 'ok', text };
  } catch {
    const kept = path.join(dataDir, `workspace.damaged-${timestamp()}.json`);
    try {
      fs.renameSync(file, kept);
      console.error(`Lamca: workspace.json was not valid JSON. It was kept as ${kept}.`);
      return { status: 'damaged', keptPath: kept };
    } catch (renameErr) {
      console.error('Lamca: workspace.json was not valid JSON and could not be moved aside.', renameErr);
      return {
        status: 'unreadable',
        code: typeof renameErr.code === 'string' ? renameErr.code : undefined,
        error: `workspace.json is damaged and could not be moved aside (${String(renameErr.message || renameErr)})`,
      };
    }
  }
}

/**
 * Returns the saved workspace text, or null for a first run. A file that is not valid JSON
 * is renamed (never deleted) so that the next save cannot overwrite it.
 */
function loadWorkspaceText(dataDir) {
  const result = loadWorkspaceStatus(dataDir);
  if (result.status === 'ok') return result.text;
  if (result.status === 'missing' || result.status === 'damaged') return null;
  // On read-only damaged files, avoid crashing callers expecting a non-throwing check;
  // callers needing lock-safe startup should use loadWorkspaceStatus().
  if (result.error && result.error.includes('damaged')) return null;
  const err = new Error(result.error || 'Could not read workspace.json');
  if (result.code) err.code = result.code;
  throw err;
}

/**
 * Moves workspace.json aside when the page could not use it, so that starting fresh can never
 * overwrite it. Returns the new path, or null when there was no file.
 */
function quarantineWorkspace(dataDir) {
  const file = workspaceFile(dataDir);
  if (!fs.existsSync(file)) return null;
  const kept = path.join(dataDir, `workspace.unreadable-${timestamp()}.json`);
  fs.renameSync(file, kept);
  return kept;
}

function readValidWorkspaceText(dataDir) {
  try {
    const text = fs.readFileSync(workspaceFile(dataDir), 'utf8');
    JSON.parse(text);
    return text;
  } catch {
    return null;
  }
}

/** Keeps a copy of the workspace as it was when the app opened, as a simple safety net. */
function keepCopyFromLastSession(dataDir) {
  const text = readValidWorkspaceText(dataDir);
  if (text !== null) writeFileAtomicSync(path.join(dataDir, 'workspace.previous.json'), text);
}

/**
 * Keeps one copy of the workspace per day in backups/, and removes copies beyond the newest
 * seven. Today's copy is written once, the first time Lamca opens that day.
 */
function writeDailyBackup(dataDir, now = new Date(), keep = BACKUP_DAYS_KEPT) {
  const text = readValidWorkspaceText(dataDir);
  if (text === null) return null;
  const backupDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const safeKeep = Math.max(1, Number.isFinite(keep) ? Math.floor(keep) : BACKUP_DAYS_KEPT);
  const dir = path.join(dataDir, 'backups');
  const file = path.join(dir, `workspace-${localDay(backupDate)}.json`);
  if (!fs.existsSync(file)) writeFileAtomicSync(file, text);

  const copies = fs
    .readdirSync(dir)
    .filter((name) => /^workspace-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort();
  for (const old of copies.slice(0, Math.max(0, copies.length - safeKeep))) {
    fs.rmSync(path.join(dir, old), { force: true });
  }
  return file;
}

// ---------- Settings ----------

function settingsFile(dataDir) {
  return path.join(dataDir, 'settings.json');
}

/** The text of settings.json, or null when there is none yet. */
function loadSettingsText(dataDir) {
  try {
    return fs.readFileSync(settingsFile(dataDir), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/** Writes settings.json. Only valid JSON is written. */
function saveSettingsText(dataDir, text) {
  JSON.parse(text);
  writeFileAtomicSync(settingsFile(dataDir), text);
}

// ---------- PDFs ----------

function pdfDir(dataDir) {
  return path.join(dataDir, 'pdfs');
}

function checkPdfId(id) {
  if (typeof id !== 'string' || !PDF_ID_PATTERN.test(id)) {
    throw new Error('Lamca: invalid PDF id.');
  }
  return id;
}

/** The three files of one PDF, inside the given folder (the pdfs folder or one below it). */
function pdfFiles(dir, id) {
  checkPdfId(id);
  return {
    pdf: path.join(dir, `${id}.pdf`),
    meta: path.join(dir, `${id}.json`),
    text: path.join(dir, `${id}.text.json`),
  };
}

/**
 * Splits a record into its small details and its page text. Older versions of Lamca kept the
 * text inside the details file, which made startup read every page of every PDF.
 */
function splitRecord(record) {
  const { pages, ...meta } = record;
  return { meta, pages: Array.isArray(pages) ? pages : [] };
}

/**
 * Lists the details of the PDFs on one map (tabId), or on every map (tabId null). Files are
 * read in parallel, and only the small details files: the page text stays on disk.
 */
async function listPdfs(dataDir, tabId) {
  const dir = pdfDir(dataDir);
  let names;
  try {
    names = await fs.promises.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const metaNames = names.filter((name) => name.endsWith('.json') && !name.endsWith('.text.json'));
  const records = await Promise.all(
    metaNames.map(async (name) => {
      const file = path.join(dir, name);
      const expectedId = name.slice(0, -'.json'.length);
      if (!PDF_ID_PATTERN.test(expectedId)) return null;
      try {
        const record = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        if (!record || typeof record !== 'object' || record.id !== expectedId) return null;
        if (tabId !== null && record.tabId !== tabId) return null;
        if (Array.isArray(record.pages)) {
          // An older record: move its text into its own file once, then keep only the details.
          const { meta, pages } = splitRecord(record);
          const files = pdfFiles(dir, expectedId);
          await writeFileAtomic(files.text, JSON.stringify(pages));
          await writeFileAtomic(files.meta, JSON.stringify(meta));
          return meta;
        }
        return record;
      } catch {
        return null; // Skip a damaged entry instead of hiding every PDF.
      }
    })
  );
  return records.filter(Boolean);
}

async function savePdf(dataDir, record, buffer) {
  if (!record || typeof record !== 'object' || typeof record.tabId !== 'string') {
    throw new Error('Lamca: PDF details are missing.');
  }
  const files = pdfFiles(pdfDir(dataDir), record.id);
  const { meta, pages } = splitRecord(record);
  // The PDF and its text go first, so its details only appear once everything is complete.
  await writeFileAtomic(files.pdf, buffer);
  await writeFileAtomic(files.text, JSON.stringify(pages));
  await writeFileAtomic(files.meta, JSON.stringify(meta));
}

/** Updates only the small PDF metadata JSON file without touching the PDF binary or text index. Refuses to resurrect deleted/trashed PDFs. */
async function updatePdfMeta(dataDir, record) {
  if (!record || typeof record !== 'object' || typeof record.tabId !== 'string') {
    throw new Error('Lamca: PDF details are missing.');
  }
  const files = pdfFiles(pdfDir(dataDir), record.id);
  try {
    await fs.promises.access(files.pdf);
    await fs.promises.access(files.meta);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
  const { meta } = splitRecord(record);
  await writeFileAtomic(files.meta, JSON.stringify(meta));
}

async function readPdf(dataDir, id) {
  try {
    return await fs.promises.readFile(pdfFiles(pdfDir(dataDir), id).pdf);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/** The searchable text of one PDF, page by page ([] when it has none). */
async function readPdfText(dataDir, id) {
  const files = pdfFiles(pdfDir(dataDir), id);
  try {
    const pages = JSON.parse(await fs.promises.readFile(files.text, 'utf8'));
    return Array.isArray(pages) ? pages : [];
  } catch (err) {
    if (err.code !== 'ENOENT') return [];
  }
  // Not split yet: the text may still be inside the details file.
  try {
    const record = JSON.parse(await fs.promises.readFile(files.meta, 'utf8'));
    return Array.isArray(record.pages) ? record.pages : [];
  } catch {
    return [];
  }
}

async function deletePdf(dataDir, id) {
  const files = pdfFiles(pdfDir(dataDir), id);
  await fs.promises.rm(files.meta, { force: true });
  await fs.promises.rm(files.text, { force: true });
  await fs.promises.rm(files.pdf, { force: true });
}

/** Moves a PDF's files between two folders with rollback if any file move fails. */
async function movePdf(fromDir, toDir, id) {
  const from = pdfFiles(fromDir, id);
  const to = pdfFiles(toDir, id);
  await fs.promises.mkdir(toDir, { recursive: true });
  const movedKeys = [];
  try {
    for (const key of ['pdf', 'text', 'meta']) {
      try {
        await fs.promises.rename(from[key], to[key]);
        movedKeys.push(key);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  } catch (err) {
    for (const key of movedKeys.reverse()) {
      try {
        await fs.promises.rename(to[key], from[key]);
      } catch {
        // Best-effort rollback
      }
    }
    throw err;
  }
}

/** Removes a PDF in a way undo can reverse: its files wait in trash/ until Lamca closes. */
function trashPdf(dataDir, id) {
  return movePdf(pdfDir(dataDir), path.join(pdfDir(dataDir), 'trash'), id);
}

/** Brings a PDF back from trash/ (undo of a removal). */
function restorePdf(dataDir, id) {
  const dir = pdfDir(dataDir);
  return movePdf(path.join(dir, 'trash'), dir, id);
}

/** Deletes everything in trash/. Run when Lamca opens and closes, after undo can no longer reach it. */
function emptyTrash(dataDir) {
  fs.rmSync(path.join(pdfDir(dataDir), 'trash'), { recursive: true, force: true });
}

/**
 * Moves PDFs whose Resource no longer exists into orphaned/. They are not deleted: someone can
 * still find them there.
 */
async function setAsidePdfs(dataDir, ids) {
  const dir = pdfDir(dataDir);
  for (const id of ids) {
    await movePdf(dir, path.join(dir, 'orphaned'), id);
  }
}

module.exports = {
  BACKUP_DAYS_KEPT,
  PDF_ID_PATTERN,
  writeFileAtomicSync,
  writeFileAtomic,
  workspaceFile,
  loadWorkspaceStatus,
  loadWorkspaceText,
  quarantineWorkspace,
  keepCopyFromLastSession,
  writeDailyBackup,
  loadSettingsText,
  saveSettingsText,
  listPdfs,
  savePdf,
  updatePdfMeta,
  readPdf,
  readPdfText,
  deletePdf,
  trashPdf,
  restorePdf,
  emptyTrash,
  setAsidePdfs,
};
