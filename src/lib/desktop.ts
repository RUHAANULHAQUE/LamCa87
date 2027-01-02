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
 * Storage & host API exposed by the Electron desktop preload (`window.lamca`).
 * Lamca runs strictly as a local-first Electron desktop application — there is no browser storage fallback.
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

/** True only when running inside the Electron desktop shell with the preload bridge attached. */
export function isElectronDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.lamca?.isDesktop);
}

/** Returns the Electron desktop API if present, or null when opened outside the desktop app. */
export function getDesktopApi(): LamcaDesktopApi | null {
  if (typeof window === 'undefined') return null;
  return window.lamca?.isDesktop ? window.lamca : null;
}

/** Returns the Electron desktop API, or throws if called outside the desktop shell. */
export function desktopApi(): LamcaDesktopApi {
  const api = getDesktopApi();
  if (!api) {
    throw new Error('Lamca requires the desktop app to read and save your local study files.');
  }
  return api;
}
