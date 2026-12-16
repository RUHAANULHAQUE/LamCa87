import type { PdfPageText, ResourcePdfIndexRecord } from '../types/lamca';

/** Commands sent from the desktop app's menu bar to the page. */
export type DesktopMenuCommand = 'undo' | 'redo' | 'tutorial' | 'import-pack' | 'export-pack' | 'backup';

/** Typed startup load result returned by the desktop shell (also accepts legacy string | null). */
export type DesktopWorkspaceLoadResult =
  | string
  | null
  | { status: 'ok'; text: string }
  | { status: 'missing' }
  | { status: 'damaged'; keptPath?: string | null }
  | { status: 'unreadable'; error: string; code?: string };

/**
 * Storage & host API used across Lamca.
 * Inside Electron, `window.lamca` writes real files in the user's data folder.
 * In a standard browser, a local-only fallback uses `localStorage` + `IndexedDB`
 * so everything still stays 100% on the student's own device with zero network calls.
 */
export interface LamcaDesktopApi {
  isDesktop: true;
  loadWorkspace: () => DesktopWorkspaceLoadResult;
  quarantineWorkspace: () => string | null;
  saveWorkspace: (json: string) => Promise<void>;
  saveWorkspaceSync: (json: string) => void;
  loadSettings: () => string | null;
  saveSettingsSync: (json: string) => void;
  listPdfs: (tabId: string | null) => Promise<ResourcePdfIndexRecord[]>;
  savePdf: (record: ResourcePdfIndexRecord, data: ArrayBuffer | Uint8Array) => Promise<void>;
  updatePdfMeta?: (record: ResourcePdfIndexRecord) => Promise<void>;
  readPdf: (id: string) => Promise<Uint8Array | null>;
  readPdfText: (id: string) => Promise<PdfPageText[]>;
  deletePdf: (id: string) => Promise<void>;
  trashPdf: (id: string) => Promise<void>;
  restorePdf: (id: string) => Promise<void>;
  setAsidePdfs: (ids: string[]) => Promise<void>;
  showDataFolder: () => Promise<void>;
  onMenuCommand: (callback: (command: DesktopMenuCommand) => void) => () => void;
}

declare global {
  interface Window {
    lamca?: LamcaDesktopApi;
  }
}

// ---------- Local-only Browser Fallback (localStorage + IndexedDB) ----------

const LS_WORKSPACE_KEY = 'lamca.workspace.v5';
const LS_SETTINGS_KEY = 'lamca.settings.v5';
const IDB_NAME = 'lamca-local-pdfs-v1';
const IDB_STORE_META = 'meta';
const IDB_STORE_BIN = 'bin';
const IDB_STORE_TEXT = 'text';
const IDB_STORE_TRASH = 'trash';

interface StoredTrashItem {
  id: string;
  meta: ResourcePdfIndexRecord;
  bin: ArrayBuffer | null;
  text: PdfPageText[];
  trashedAtMs?: number;
  reason?: 'trash' | 'orphaned';
}

const MAX_BROWSER_TRASH_ITEMS = 12;
const BROWSER_TRASH_TTL_MS = 24 * 60 * 60 * 1000;

function openPdfDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_META)) db.createObjectStore(IDB_STORE_META, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(IDB_STORE_BIN)) db.createObjectStore(IDB_STORE_BIN);
      if (!db.objectStoreNames.contains(IDB_STORE_TEXT)) db.createObjectStore(IDB_STORE_TEXT);
      if (!db.objectStoreNames.contains(IDB_STORE_TRASH)) db.createObjectStore(IDB_STORE_TRASH, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open local PDF storage.'));
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

function toArrayBuffer(data: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data.slice(0);
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

let browserApiSingleton: LamcaDesktopApi | null = null;

function createBrowserLocalApi(): LamcaDesktopApi {
  return {
    isDesktop: true,
    loadWorkspace: () => {
      try {
        const raw = window.localStorage.getItem(LS_WORKSPACE_KEY);
        return raw === null ? { status: 'missing' } : { status: 'ok', text: raw };
      } catch (err) {
        const name = err instanceof Error ? err.name : undefined;
        const message = err instanceof Error ? err.message : String(err);
        return {
          status: 'unreadable',
          code: name,
          error: `Browser storage is blocked or unavailable (${message}).`,
        };
      }
    },
    quarantineWorkspace: () => {
      try {
        const raw = window.localStorage.getItem(LS_WORKSPACE_KEY);
        if (raw === null) return null;
        const backupKey = `${LS_WORKSPACE_KEY}.unreadable.${Date.now()}`;
        try {
          window.localStorage.setItem(backupKey, raw);
          window.localStorage.removeItem(LS_WORKSPACE_KEY);
          return `browser storage (${backupKey})`;
        } catch {
          // QuotaExceededError: free the active key first, then retry saving the quarantine copy
          window.localStorage.removeItem(LS_WORKSPACE_KEY);
          try {
            window.localStorage.setItem(backupKey, raw);
            return `browser storage (${backupKey})`;
          } catch {
            return null;
          }
        }
      } catch {
        return null;
      }
    },
    saveWorkspace: async (json: string) => {
      window.localStorage.setItem(LS_WORKSPACE_KEY, json);
    },
    saveWorkspaceSync: (json: string) => {
      window.localStorage.setItem(LS_WORKSPACE_KEY, json);
    },
    loadSettings: () => {
      try {
        return window.localStorage.getItem(LS_SETTINGS_KEY);
      } catch {
        return null;
      }
    },
    saveSettingsSync: (json: string) => {
      window.localStorage.setItem(LS_SETTINGS_KEY, json);
    },
    listPdfs: async (tabId: string | null) => {
      try {
        const db = await openPdfDb();
        const tx = db.transaction(IDB_STORE_META, 'readonly');
        const all = (await idbReq(tx.objectStore(IDB_STORE_META).getAll())) as ResourcePdfIndexRecord[];
        db.close();
        const filtered = tabId === null ? all : all.filter((r) => r.tabId === tabId);
        return filtered.sort((a, b) => (b.uploadedAt || '').localeCompare(a.uploadedAt || ''));
      } catch {
        return [];
      }
    },
    savePdf: async (record: ResourcePdfIndexRecord, data: ArrayBuffer | Uint8Array) => {
      const db = await openPdfDb();
      const { pages, ...metaOnly } = record;
      const tx = db.transaction([IDB_STORE_META, IDB_STORE_BIN, IDB_STORE_TEXT], 'readwrite');
      tx.objectStore(IDB_STORE_META).put(metaOnly);
      tx.objectStore(IDB_STORE_BIN).put(toArrayBuffer(data), record.id);
      if (pages) {
        tx.objectStore(IDB_STORE_TEXT).put(pages, record.id);
      }
      await idbTxDone(tx);
      db.close();
    },
    updatePdfMeta: async (record: ResourcePdfIndexRecord) => {
      const db = await openPdfDb();
      const { pages: _pages, ...metaOnly } = record;
      const tx = db.transaction([IDB_STORE_META, IDB_STORE_BIN], 'readwrite');
      const [existingMeta, existingBin] = await Promise.all([
        idbReq(tx.objectStore(IDB_STORE_META).get(record.id)),
        idbReq(tx.objectStore(IDB_STORE_BIN).get(record.id)),
      ]);
      if (existingMeta && existingBin) {
        tx.objectStore(IDB_STORE_META).put(metaOnly);
      }
      await idbTxDone(tx);
      db.close();
    },
    readPdf: async (id: string) => {
      try {
        const db = await openPdfDb();
        const tx = db.transaction(IDB_STORE_BIN, 'readonly');
        const buf = (await idbReq(tx.objectStore(IDB_STORE_BIN).get(id))) as ArrayBuffer | undefined;
        db.close();
        return buf ? new Uint8Array(buf) : null;
      } catch {
        return null;
      }
    },
    readPdfText: async (id: string) => {
      try {
        const db = await openPdfDb();
        const tx = db.transaction(IDB_STORE_TEXT, 'readonly');
        const pages = (await idbReq(tx.objectStore(IDB_STORE_TEXT).get(id))) as PdfPageText[] | undefined;
        db.close();
        return Array.isArray(pages) ? pages : [];
      } catch {
        return [];
      }
    },
    deletePdf: async (id: string) => {
      const db = await openPdfDb();
      const tx = db.transaction([IDB_STORE_META, IDB_STORE_BIN, IDB_STORE_TEXT], 'readwrite');
      tx.objectStore(IDB_STORE_META).delete(id);
      tx.objectStore(IDB_STORE_BIN).delete(id);
      tx.objectStore(IDB_STORE_TEXT).delete(id);
      await idbTxDone(tx);
      db.close();
    },
    trashPdf: async (id: string) => {
      const db = await openPdfDb();
      const readTx = db.transaction(
        [IDB_STORE_META, IDB_STORE_BIN, IDB_STORE_TEXT, IDB_STORE_TRASH],
        'readonly'
      );
      const [meta, bin, text, existingTrash] = await Promise.all([
        idbReq(readTx.objectStore(IDB_STORE_META).get(id)) as Promise<ResourcePdfIndexRecord | undefined>,
        idbReq(readTx.objectStore(IDB_STORE_BIN).get(id)) as Promise<ArrayBuffer | undefined>,
        idbReq(readTx.objectStore(IDB_STORE_TEXT).get(id)) as Promise<PdfPageText[] | undefined>,
        idbReq(readTx.objectStore(IDB_STORE_TRASH).getAll()) as Promise<StoredTrashItem[]>,
      ]);
      const nowMs = Date.now();
      const writeTx = db.transaction(
        [IDB_STORE_META, IDB_STORE_BIN, IDB_STORE_TEXT, IDB_STORE_TRASH],
        'readwrite'
      );
      const trashStore = writeTx.objectStore(IDB_STORE_TRASH);
      // Prune stale trash records so browser IndexedDB does not leak quota indefinitely
      const regularTrash = existingTrash
        .filter((item) => item.id !== id && item.reason !== 'orphaned')
        .sort((a, b) => (a.trashedAtMs ?? 0) - (b.trashedAtMs ?? 0));
      for (const old of regularTrash) {
        if (nowMs - (old.trashedAtMs ?? 0) > BROWSER_TRASH_TTL_MS) {
          trashStore.delete(old.id);
        }
      }
      const surviving = regularTrash.filter(
        (old) => nowMs - (old.trashedAtMs ?? 0) <= BROWSER_TRASH_TTL_MS
      );
      const overflowCount = Math.max(0, surviving.length + 1 - MAX_BROWSER_TRASH_ITEMS);
      for (let i = 0; i < overflowCount; i += 1) {
        trashStore.delete(surviving[i].id);
      }
      if (meta) {
        const item: StoredTrashItem = {
          id,
          meta,
          bin: bin ?? null,
          text: Array.isArray(text) ? text : [],
          trashedAtMs: nowMs,
          reason: 'trash',
        };
        trashStore.put(item);
      }
      writeTx.objectStore(IDB_STORE_META).delete(id);
      writeTx.objectStore(IDB_STORE_BIN).delete(id);
      writeTx.objectStore(IDB_STORE_TEXT).delete(id);
      await idbTxDone(writeTx);
      db.close();
    },
    restorePdf: async (id: string) => {
      const db = await openPdfDb();
      const readTx = db.transaction(IDB_STORE_TRASH, 'readonly');
      const trashed = (await idbReq(
        readTx.objectStore(IDB_STORE_TRASH).get(id)
      )) as StoredTrashItem | undefined;
      if (!trashed) {
        db.close();
        return;
      }
      const writeTx = db.transaction(
        [IDB_STORE_META, IDB_STORE_BIN, IDB_STORE_TEXT, IDB_STORE_TRASH],
        'readwrite'
      );
      writeTx.objectStore(IDB_STORE_META).put(trashed.meta);
      if (trashed.bin) writeTx.objectStore(IDB_STORE_BIN).put(trashed.bin, id);
      writeTx.objectStore(IDB_STORE_TEXT).put(trashed.text, id);
      writeTx.objectStore(IDB_STORE_TRASH).delete(id);
      await idbTxDone(writeTx);
      db.close();
    },
    setAsidePdfs: async (ids: string[]) => {
      if (ids.length === 0) return;
      const db = await openPdfDb();
      const nowMs = Date.now();
      for (const id of ids) {
        const readTx = db.transaction([IDB_STORE_META, IDB_STORE_BIN, IDB_STORE_TEXT], 'readonly');
        const [meta, bin, text] = await Promise.all([
          idbReq(readTx.objectStore(IDB_STORE_META).get(id)) as Promise<ResourcePdfIndexRecord | undefined>,
          idbReq(readTx.objectStore(IDB_STORE_BIN).get(id)) as Promise<ArrayBuffer | undefined>,
          idbReq(readTx.objectStore(IDB_STORE_TEXT).get(id)) as Promise<PdfPageText[] | undefined>,
        ]);
        const writeTx = db.transaction(
          [IDB_STORE_META, IDB_STORE_BIN, IDB_STORE_TEXT, IDB_STORE_TRASH],
          'readwrite'
        );
        if (meta) {
          const item: StoredTrashItem = {
            id,
            meta,
            bin: bin ?? null,
            text: Array.isArray(text) ? text : [],
            trashedAtMs: nowMs,
            reason: 'orphaned',
          };
          writeTx.objectStore(IDB_STORE_TRASH).put(item);
        }
        writeTx.objectStore(IDB_STORE_META).delete(id);
        writeTx.objectStore(IDB_STORE_BIN).delete(id);
        writeTx.objectStore(IDB_STORE_TEXT).delete(id);
        await idbTxDone(writeTx);
      }
      db.close();
    },
    showDataFolder: async () => {
      // No-op in browser mode; desktop button is hidden when !isElectronDesktop().
    },
    onMenuCommand: () => () => {},
  };
}

/** True only when running inside the Electron desktop shell (exposes Show Data Folder, native menus). */
export function isElectronDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.lamca?.isDesktop);
}

/** Returns Electron API if present, or local browser storage API when running in a browser. */
export function getDesktopApi(): LamcaDesktopApi | null {
  if (typeof window === 'undefined') return null;
  if (window.lamca?.isDesktop) return window.lamca;
  if (!browserApiSingleton) {
    browserApiSingleton = createBrowserLocalApi();
  }
  return browserApiSingleton;
}

/** The active local storage API (Electron files or browser localStorage/IndexedDB). */
export function desktopApi(): LamcaDesktopApi {
  const api = getDesktopApi();
  if (!api) throw new Error('Lamca storage is unavailable outside a browser or desktop window.');
  return api;
}
