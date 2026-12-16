/**
 * Undo and redo history.
 *
 * Every change to the map is recorded as a "snapshot" entry holding the state before and after
 * it. Changes that live outside the map data (such as attaching or removing a PDF) are recorded
 * as "external" entries that know how to undo and redo themselves.
 */

export const HISTORY_LIMIT = 100;

/** Edits that share a merge key and land within this window become one undo step (typing). */
export const MERGE_WINDOW_MS = 1500;

/** Work outside the map data that belongs to a snapshot change, such as moving its PDFs aside. */
export interface SideEffects {
  undo: () => void | Promise<void>;
  redo: () => void | Promise<void>;
}

export interface SnapshotEntry<T> {
  kind: 'snapshot';
  label: string;
  before: T;
  after: T;
  mergeKey?: string;
  at: number;
  /** Runs after the map data is restored, so a change and its side effects undo as one step. */
  effects?: SideEffects;
}

export interface ExternalEntry {
  kind: 'external';
  label: string;
  undo: () => void | Promise<void>;
  redo: () => void | Promise<void>;
}

export type HistoryEntry<T> = SnapshotEntry<T> | ExternalEntry;

export interface HistoryState<T> {
  past: HistoryEntry<T>[];
  future: HistoryEntry<T>[];
}

export function createHistory<T>(): HistoryState<T> {
  return { past: [], future: [] };
}

/**
 * Records a new change. A new change always clears the redo stack.
 * Consecutive snapshot changes with the same merge key, made close together, are merged into one
 * entry that keeps the oldest "before" state, so typing a paragraph is undone in one step.
 */
export function recordEntry<T>(
  state: HistoryState<T>,
  entry: HistoryEntry<T>,
  limit: number = HISTORY_LIMIT
): HistoryState<T> {
  const last = state.past[state.past.length - 1];
  if (
    entry.kind === 'snapshot' &&
    entry.mergeKey &&
    !entry.effects &&
    last &&
    last.kind === 'snapshot' &&
    !last.effects &&
    last.mergeKey === entry.mergeKey &&
    entry.at >= last.at &&
    entry.at - last.at <= MERGE_WINDOW_MS
  ) {
    const merged: SnapshotEntry<T> = { ...last, after: entry.after, at: entry.at };
    return { past: [...state.past.slice(0, -1), merged], future: [] };
  }

  const past = [...state.past, entry];
  return {
    past: past.length > limit ? past.slice(past.length - limit) : past,
    future: [],
  };
}

/** Takes the most recent change off the past stack and moves it onto the redo stack. */
export function takeUndo<T>(
  state: HistoryState<T>
): { state: HistoryState<T>; entry: HistoryEntry<T> } | null {
  const entry = state.past[state.past.length - 1];
  if (!entry) return null;
  return {
    entry,
    state: { past: state.past.slice(0, -1), future: [...state.future, entry] },
  };
}

/** Takes the most recently undone change off the redo stack and moves it back onto the past. */
export function takeRedo<T>(
  state: HistoryState<T>
): { state: HistoryState<T>; entry: HistoryEntry<T> } | null {
  const entry = state.future[state.future.length - 1];
  if (!entry) return null;
  return {
    entry,
    state: { past: [...state.past, entry], future: state.future.slice(0, -1) },
  };
}
