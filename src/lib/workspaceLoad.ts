import type { WorkspaceData } from '../types/lamca';
import { validateWorkspaceImport } from './masteryEngine.ts';

/** What Lamca found when it opened the saved maps. */
export type WorkspaceLoadResult =
  /** Nothing saved yet: a first run. */
  | { kind: 'fresh' }
  /** Loaded. `repairs` lists anything that had to be fixed on the way (usually empty). */
  | { kind: 'loaded'; data: WorkspaceData; repairs: string[] }
  /** Saved by a newer Lamca. The file must be left exactly as it is. */
  | { kind: 'newer'; message: string }
  /** Saved data exists but none of it could be read. It must be kept, never overwritten. */
  | { kind: 'unreadable'; errors: string[] };

/**
 * Decides what to open from the saved candidates (newest format first). Never returns a blank
 * workspace when there was saved data, so starting fresh can't silently replace someone's maps.
 */
export function resolveStoredWorkspace(candidates: unknown[]): WorkspaceLoadResult {
  if (candidates.length === 0) return { kind: 'fresh' };
  let firstErrors: string[] | null = null;
  for (const candidate of candidates) {
    const checked = validateWorkspaceImport(candidate);
    if (checked.ok) return { kind: 'loaded', data: checked.data, repairs: checked.repairs };
    if (checked.newerVersion) return { kind: 'newer', message: checked.errors[0] };
    firstErrors ??= checked.errors;
  }
  return { kind: 'unreadable', errors: firstErrors ?? [] };
}
