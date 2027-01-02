import type { ThemeMode } from '../types/lamca';
import { desktopApi } from './desktop.ts';

/*
 * Small preferences Lamca remembers between sessions that are not part of your maps:
 * the notebook/sketchbook theme and 24-hour recall toggle.
 */

export interface LamcaSettings {
  /** Warm paper notebook (default light) or dark sketchbook (chalk on dark charcoal). */
  theme: ThemeMode;
  /** When true, surfaces 24-hour recall reminders and TopBar due-count badge. */
  recallEnabled: boolean;
}

const DEFAULTS: LamcaSettings = {
  theme: 'paper',
  recallEnabled: true,
};

const SAVE_DELAY_MS = 300;

let current: LamcaSettings | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function normalizeTheme(value: unknown): ThemeMode {
  return value === 'sketchbook' ? 'sketchbook' : 'paper';
}

function fromJson(text: string | null): LamcaSettings | null {
  if (text === null) return null;
  try {
    const raw = JSON.parse(text) as Partial<LamcaSettings> | null;
    if (!raw || typeof raw !== 'object') return { ...DEFAULTS };
    return {
      theme: normalizeTheme(raw.theme),
      recallEnabled: typeof raw.recallEnabled === 'boolean' ? raw.recallEnabled : true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Lamca's settings, read once from desktop settings.json. */
export function getSettings(): LamcaSettings {
  if (current) return current;
  const saved = fromJson(desktopApi().loadSettings());
  current = saved ?? { ...DEFAULTS };
  return current;
}

function writeNow() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (!current) return;
  try {
    desktopApi().saveSettingsSync(JSON.stringify(current));
  } catch (err) {
    console.error('Lamca could not save settings.', err);
  }
}

export function updateSettings(patch: Partial<LamcaSettings>, { now = false } = {}) {
  current = { ...getSettings(), ...patch };
  if (now) {
    writeNow();
    return;
  }
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, SAVE_DELAY_MS);
}

export function flushSettings() {
  if (saveTimer) writeNow();
}
