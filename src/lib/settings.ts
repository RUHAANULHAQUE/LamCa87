import type { ThemeMode } from '../types/lamca';
import { desktopApi } from './desktop.ts';

/*
 * Small preferences Lamca remembers between sessions that are not part of your maps:
 * the running timer and the notebook/sketchbook theme.
 */

export interface LamcaSettings {
  /** The timer that is running or paused, as saved (useStudyTimer checks it when read). */
  timer: unknown;
  /** Warm paper notebook (default light) or dark sketchbook (chalk on dark charcoal). */
  theme: ThemeMode;
  /** When true, masks ticking study timer numbers while keeping controls visible. */
  hideTimerClock: boolean;
  /** When true, surfaces 24-hour recall reminders and TopBar due-count badge. */
  recallEnabled: boolean;
}

const DEFAULTS: LamcaSettings = {
  timer: null,
  theme: 'paper',
  hideTimerClock: false,
  recallEnabled: true,
};

const OLD_KEYS = {
  timer: 'strata_active_timer_v1',
  tourSeen: 'lamca.tutorialSeen.v2',
  tourSeenV1: 'lamca.tutorialSeen.v1',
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
      timer: raw.timer ?? null,
      theme: normalizeTheme(raw.theme),
      hideTimerClock: raw.hideTimerClock === true,
      recallEnabled: typeof raw.recallEnabled === 'boolean' ? raw.recallEnabled : true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function takeOldSettings(): LamcaSettings | null {
  try {
    const storage = window.localStorage;
    const timerText = storage.getItem(OLD_KEYS.timer);
    const hasOldKeys = Object.values(OLD_KEYS).some((key) => storage.getItem(key) !== null);
    if (!hasOldKeys) return null;
    let timer: unknown = null;
    try {
      timer = timerText === null ? null : JSON.parse(timerText);
    } catch {
      timer = null;
    }
    for (const key of Object.values(OLD_KEYS)) storage.removeItem(key);
    return { timer, theme: 'paper', hideTimerClock: false, recallEnabled: true };
  } catch {
    return null;
  }
}

/** Lamca's settings, read once from local storage or settings.json. */
export function getSettings(): LamcaSettings {
  if (current) return current;
  const saved = fromJson(desktopApi().loadSettings());
  if (saved) {
    current = saved;
  } else {
    const old = takeOldSettings();
    current = old ?? { ...DEFAULTS };
    if (old) writeNow();
  }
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
