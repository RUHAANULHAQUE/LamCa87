import type { ActiveTimerSession } from '../types/lamca';

/**
 * Every timer counts up. The timer bar and Focus Studio can turn it into a countdown of this
 * many minutes, for a focused session with a set end.
 */
export const COUNTDOWN_MINUTES = 25;

/**
 * A running timer that was not seen for longer than this was not being watched: Lamca was
 * closed or the computer slept. It is paused at the moment it was last seen, so hours away
 * are never logged as study.
 */
export const MAX_UNSEEN_MS = 5 * 60_000;

/**
 * Pauses a running timer at the moment it was last seen if that was too long ago.
 * Returns the session unchanged when it was seen recently.
 */
export function pauseIfUnseen(
  session: ActiveTimerSession,
  nowMs: number = Date.now()
): ActiveTimerSession {
  if (session.runningSinceMs === null) return session;
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeAccumulated =
    Number.isFinite(session.accumulatedSeconds) && session.accumulatedSeconds >= 0
      ? Math.floor(session.accumulatedSeconds)
      : 0;
  const safePresetMinutes =
    Number.isFinite(session.presetMinutes) && session.presetMinutes > 0
      ? Math.round(session.presetMinutes)
      : COUNTDOWN_MINUTES;

  if (
    !Number.isFinite(session.runningSinceMs) ||
    (session.lastSeenMs !== undefined && !Number.isFinite(session.lastSeenMs))
  ) {
    let accumulated = safeAccumulated;
    if (session.mode === 'countdown') {
      accumulated = Math.min(accumulated, safePresetMinutes * 60);
    }
    return {
      ...session,
      presetMinutes: safePresetMinutes,
      accumulatedSeconds: accumulated,
      runningSinceMs: null,
      lastSeenMs: safeNow,
    };
  }

  const lastSeen = session.lastSeenMs ?? session.runningSinceMs;

  // Backward system clock jump (NTP/DST/manual change): preserve elapsed time accrued
  // before the jump and re-anchor to safeNow so the timer never freezes waiting to catch up.
  if (safeNow < lastSeen || safeNow < session.runningSinceMs) {
    const priorSeconds = Math.max(0, Math.floor((lastSeen - session.runningSinceMs) / 1000));
    let accumulated = safeAccumulated + priorSeconds;
    if (session.mode === 'countdown') {
      accumulated = Math.min(accumulated, safePresetMinutes * 60);
    }
    return {
      ...session,
      presetMinutes: safePresetMinutes,
      accumulatedSeconds: accumulated,
      runningSinceMs: safeNow,
      lastSeenMs: safeNow,
    };
  }

  if (safeNow - lastSeen <= MAX_UNSEEN_MS) return session;
  const countedUntil = Math.max(session.runningSinceMs, lastSeen);
  let accumulated =
    safeAccumulated + Math.floor((countedUntil - session.runningSinceMs) / 1000);
  if (session.mode === 'countdown') {
    accumulated = Math.min(accumulated, safePresetMinutes * 60);
  }
  return {
    ...session,
    presetMinutes: safePresetMinutes,
    accumulatedSeconds: accumulated,
    runningSinceMs: null,
    lastSeenMs: safeNow,
    pausedAfterGapMinutes: Math.round((safeNow - lastSeen) / 60_000),
  };
}
