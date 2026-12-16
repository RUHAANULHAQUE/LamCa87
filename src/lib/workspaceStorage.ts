import type { WorkspaceData } from '../types/lamca';
import { desktopApi } from './desktop.ts';

const SAVE_DELAY_MS = 300;

export type StoredWorkspaceReadResult =
  | { kind: 'ok'; candidates: unknown[] }
  | { kind: 'missing' }
  | { kind: 'damaged'; keptPath: string | null }
  | { kind: 'locked'; error: string; code?: string };

/**
 * Reads workspace.json and distinguishes a genuine first run (missing file) from a
 * transient OS file lock / permission error so Lamca never silently overwrites student data.
 */
export function readStoredWorkspaceStatus(): StoredWorkspaceReadResult {
  try {
    const raw = desktopApi().loadWorkspace();
    if (raw === null) return { kind: 'missing' };
    if (typeof raw === 'string') {
      try {
        return { kind: 'ok', candidates: [JSON.parse(raw)] };
      } catch {
        return { kind: 'damaged', keptPath: null };
      }
    }
    if (raw.status === 'missing') return { kind: 'missing' };
    if (raw.status === 'damaged') return { kind: 'damaged', keptPath: raw.keptPath ?? null };
    if (raw.status === 'unreadable') {
      return { kind: 'locked', error: raw.error, code: raw.code };
    }
    try {
      return { kind: 'ok', candidates: [JSON.parse(raw.text)] };
    } catch {
      return { kind: 'damaged', keptPath: null };
    }
  } catch (err) {
    return { kind: 'locked', error: describeSaveError(err) };
  }
}

/**
 * Reads the saved workspace (workspace.json) as JSON-parsed values. Returns [] on a first run.
 * A list, so that what decides what to open (workspaceLoad.ts) needs no change if there is
 * ever more than one place to look.
 */
export function readStoredWorkspaceCandidates(): unknown[] {
  const status = readStoredWorkspaceStatus();
  return status.kind === 'ok' ? status.candidates : [];
}

/**
 * Moves saved maps that could not be read out of the way, so that starting fresh never writes
 * over them. Returns where they were kept, for telling the person.
 */
export function quarantineStoredWorkspace(): string | null {
  try {
    return desktopApi().quarantineWorkspace();
  } catch {
    return null;
  }
}

/**
 * Sent just before the final save when the window closes. Anything that holds an edit back
 * for a moment (such as notes, which save when typing pauses) listens for it and hands the
 * edit over right away, so the final save includes it.
 */
export const FLUSH_EDITS_EVENT = 'lamca:flush-edits';

/** How long to wait before trying a failed save again (a newer change also tries again). */
const RETRY_DELAY_MS = 15_000;

let pendingWorkspace: WorkspaceData | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** The save that failed and waits for its retry, so closing the window can try it once more. */
let retryJson: string | null = null;
/** The save currently in flight over async IPC, so closing the window flushes it synchronously. */
let inFlightJson: string | null = null;
let inFlightAttempt = 0;
let savingBlocked = false;
/** Counts writes, so a retry never writes over a newer save. */
let writeCount = 0;

// ---------- Telling the person when saving fails ----------

type SaveProblemListener = (problem: string | null) => void;
const saveProblemListeners = new Set<SaveProblemListener>();
let saveProblem: string | null = null;

/**
 * Calls `listener` with a short description of why saving fails, or null once saving works
 * again. Returns a function that stops listening.
 */
export function onSaveProblemChange(listener: SaveProblemListener): () => void {
  saveProblemListeners.add(listener);
  listener(saveProblem);
  return () => {
    saveProblemListeners.delete(listener);
  };
}

function reportSaveProblem(problem: string | null) {
  if (problem === saveProblem) return;
  saveProblem = problem;
  for (const listener of saveProblemListeners) listener(problem);
}

/** Turns a failed save into words a learner can act on. */
export function describeSaveError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err ?? '');
  if (/ENOSPC|no space left/i.test(text)) return 'the disk is full';
  if (/EROFS|read-only file system/i.test(text)) return 'the data folder is read-only';
  if (/EACCES|EPERM|permission denied|operation not permitted/i.test(text)) {
    return 'Lamca is not allowed to write to its data folder';
  }
  const short = text.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^Error:\s*/, '');
  // File errors end with the paths involved, which only make the message harder to read.
  const firstPart = short.split(/,\s/)[0].trim();
  return firstPart ? `of an error: ${firstPart.slice(0, 120)}` : 'of an unknown error';
}

// ---------- Saving ----------

/**
 * Stops all saving for this session. Used when the saved maps came from a newer Lamca, so the
 * file stays exactly as it is.
 */
export function blockWorkspaceSaving() {
  savingBlocked = true;
  pendingWorkspace = null;
  inFlightJson = null;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  cancelRetry();
}

/** Re-enables saving after recovering from a transient startup file lock. */
export function unblockWorkspaceSaving() {
  savingBlocked = false;
}

function cancelRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retryJson = null;
}

function retryLater(json: string, attempt: number) {
  cancelRetry();
  if (typeof window === 'undefined') return;
  retryJson = json;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    retryJson = null;
    // A newer change was saved or is about to be: that save carries everything.
    if (
      typeof window === 'undefined' ||
      attempt !== writeCount ||
      pendingWorkspace !== null ||
      savingBlocked
    ) {
      return;
    }
    writeNow(json);
  }, RETRY_DELAY_MS);
  (retryTimer as unknown as { unref?: () => void })?.unref?.();
}

function writeNow(json: string) {
  writeCount += 1;
  const attempt = writeCount;
  inFlightJson = json;
  inFlightAttempt = attempt;
  const failed = (err: unknown) => {
    if (inFlightAttempt === attempt) inFlightJson = null;
    console.error('Lamca could not save your workspace file.', err);
    if (attempt !== writeCount) return;
    reportSaveProblem(describeSaveError(err));
    retryLater(json, attempt);
  };
  try {
    desktopApi().saveWorkspace(json).then(() => {
      if (inFlightAttempt === attempt) inFlightJson = null;
      if (attempt === writeCount) reportSaveProblem(null);
    }, failed);
  } catch (err) {
    failed(err);
  }
}

/**
 * Saves the workspace shortly after the last change, so fast typing writes once. The text is
 * only built when the save happens, not on every keystroke.
 */
export function scheduleWorkspaceSave(workspace: WorkspaceData) {
  if (savingBlocked) return;
  pendingWorkspace = workspace;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (pendingWorkspace !== null) {
      const json = JSON.stringify(pendingWorkspace);
      pendingWorkspace = null;
      writeNow(json);
    }
  }, SAVE_DELAY_MS);
}

/**
 * Writes any pending or in-flight save immediately. Called when the window is closing. Edits that were
 * still waiting (such as notes being typed) are handed over first, so they are saved too.
 */
export function flushWorkspaceSave() {
  try {
    window.dispatchEvent(new Event(FLUSH_EDITS_EVENT));
  } catch (err) {
    console.error('Lamca could not finish an edit before closing.', err);
  }
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (savingBlocked) return;
  // The newest changes, an async IPC save still in flight, or a failed save awaiting retry.
  const json =
    pendingWorkspace !== null
      ? JSON.stringify(pendingWorkspace)
      : inFlightJson ?? retryJson;
  pendingWorkspace = null;
  inFlightJson = null;
  cancelRetry();
  if (json === null) return;
  try {
    desktopApi().saveWorkspaceSync(json);
    reportSaveProblem(null);
  } catch (err) {
    console.error('Lamca could not save your workspace file.', err);
    reportSaveProblem(describeSaveError(err));
    retryLater(json, writeCount);
  }
}
