import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveTimerSession, TimerMode } from '../types/lamca';
import { COUNTDOWN_MINUTES, pauseIfUnseen } from '../lib/timer';
import { flushSettings, getSettings, updateSettings } from '../lib/settings';

/** How often a running timer records that it is still alive. */
const HEARTBEAT_MS = 30_000;
/** A short, quiet two-note chime made on the spot: no sound file, no permission needed. */
function playChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const start = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = start + i * 0.28;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.65);
    });
    window.setTimeout(() => void ctx.close(), 1500);
  } catch {
    // Sound is a nicety; the timer works without it.
  }
}

/** The saved timer from settings.json, or null when there is none or it can't be used. */
function parseTimerSession(raw: unknown): ActiveTimerSession | null {
  try {
    const parsed = raw as Partial<ActiveTimerSession> | null;
    if (
      !parsed ||
      typeof parsed.resourceId !== 'string' ||
      typeof parsed.tabId !== 'string' ||
      (parsed.mode !== 'countdown' && parsed.mode !== 'stopwatch')
    ) {
      return null;
    }
    return {
      resourceId: parsed.resourceId,
      tabId: parsed.tabId,
      mode: parsed.mode,
      presetMinutes:
        typeof parsed.presetMinutes === 'number' && parsed.presetMinutes > 0
          ? Math.round(parsed.presetMinutes)
          : COUNTDOWN_MINUTES,
      accumulatedSeconds:
        typeof parsed.accumulatedSeconds === 'number' && parsed.accumulatedSeconds >= 0
          ? Math.floor(parsed.accumulatedSeconds)
          : 0,
      runningSinceMs:
        typeof parsed.runningSinceMs === 'number' && Number.isFinite(parsed.runningSinceMs)
          ? parsed.runningSinceMs
          : null,
      scratchpad: typeof parsed.scratchpad === 'string' ? parsed.scratchpad : '',
      expanded: Boolean(parsed.expanded),
      notesRevealed: Boolean(parsed.notesRevealed),
      startedAtIso:
        typeof parsed.startedAtIso === 'string' ? parsed.startedAtIso : new Date().toISOString(),
      lastSeenMs:
        typeof parsed.lastSeenMs === 'number' && Number.isFinite(parsed.lastSeenMs)
          ? parsed.lastSeenMs
          : undefined,
      pausedAfterGapMinutes:
        typeof parsed.pausedAfterGapMinutes === 'number' ? parsed.pausedAfterGapMinutes : undefined,
    };
  } catch {
    return null;
  }
}

export function computeTimerElapsedSeconds(
  session: ActiveTimerSession | null,
  nowMs: number = Date.now()
): number {
  if (!session) return 0;
  const runningDelta =
    session.runningSinceMs !== null ? Math.max(0, Math.floor((nowMs - session.runningSinceMs) / 1000)) : 0;
  return session.accumulatedSeconds + runningDelta;
}

export function useStudyTimer() {
  const restoredAdjustedRef = useRef(false);
  const [session, setSession] = useState<ActiveTimerSession | null>(() => {
    const restored = parseTimerSession(getSettings().timer);
    if (!restored) return null;
    const checked = pauseIfUnseen(restored);
    if (checked !== restored) restoredAdjustedRef.current = true;
    return checked;
  });
  const sessionRef = useRef<ActiveTimerSession | null>(session);
  sessionRef.current = session;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const didMountRef = useRef(false);
  // Kept in settings.json, so a timer carries on after Lamca is closed and opened again.
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      if (restoredAdjustedRef.current) {
        restoredAdjustedRef.current = false;
        updateSettings({ timer: session });
      }
      return;
    }
    updateSettings({ timer: session });
  }, [session]);

  useEffect(() => {
    window.addEventListener('beforeunload', flushSettings);
    return () => window.removeEventListener('beforeunload', flushSettings);
  }, []);

  // Live 1s tick while running
  const isRunning = Boolean(session && session.runningSinceMs !== null);
  useEffect(() => {
    if (!isRunning) return;
    setNowMs(Date.now());
    let lastBeatMs = 0;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      // Notice a computer that slept, and remember that the timer is still being watched.
      setSession((prev) => {
        if (!prev || prev.runningSinceMs === null) return prev;
        const checked = pauseIfUnseen(prev, now);
        if (checked !== prev) return checked;
        if (now - lastBeatMs < HEARTBEAT_MS) return prev;
        lastBeatMs = now;
        return { ...prev, lastSeenMs: now };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [isRunning]);

  const elapsedSeconds = computeTimerElapsedSeconds(session, nowMs);
  const targetSeconds = session ? session.presetMinutes * 60 : 0;
  const remainingSeconds =
    session && session.mode === 'countdown' ? Math.max(0, targetSeconds - elapsedSeconds) : 0;
  const isCountdownComplete = Boolean(
    session && session.mode === 'countdown' && remainingSeconds === 0 && elapsedSeconds >= targetSeconds
  );

  // Auto-freeze countdown when it reaches 0 so elapsed doesn't keep climbing unexpectedly,
  // and play a short chime if it ran out while Lamca was open.
  useEffect(() => {
    if (isCountdownComplete && session?.runningSinceMs !== null) {
      playChime();
      setSession((prev) => {
        if (!prev || prev.runningSinceMs === null) return prev;
        return {
          ...prev,
          accumulatedSeconds: prev.presetMinutes * 60,
          runningSinceMs: null,
        };
      });
    }
  }, [isCountdownComplete, session?.runningSinceMs]);

  const startSession = useCallback(
    (opts: {
      resourceId: string;
      tabId: string;
      mode: TimerMode;
      presetMinutes?: number;
      expanded?: boolean;
    }) => {
      const now = Date.now();
      setNowMs(now);
      setSession({
        resourceId: opts.resourceId,
        tabId: opts.tabId,
        mode: opts.mode,
        presetMinutes: opts.presetMinutes ?? COUNTDOWN_MINUTES,
        accumulatedSeconds: 0,
        runningSinceMs: now,
        scratchpad: '',
        expanded: opts.expanded ?? false,
        notesRevealed: false,
        startedAtIso: new Date(now).toISOString(),
        lastSeenMs: now,
      });
    },
    []
  );

  const pause = useCallback(() => {
    const now = Date.now();
    setNowMs(now);
    setSession((prev) => {
      if (!prev || prev.runningSinceMs === null) return prev;
      const delta = Math.max(0, Math.floor((now - prev.runningSinceMs) / 1000));
      return {
        ...prev,
        accumulatedSeconds: prev.accumulatedSeconds + delta,
        runningSinceMs: null,
      };
    });
  }, []);

  const resume = useCallback(() => {
    const now = Date.now();
    setNowMs(now);
    setSession((prev) => {
      if (!prev || prev.runningSinceMs !== null) return prev;
      return {
        ...prev,
        runningSinceMs: now,
        lastSeenMs: now,
        pausedAfterGapMinutes: undefined,
      };
    });
  }, []);

  const reset = useCallback(() => {
    const now = Date.now();
    setNowMs(now);
    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        accumulatedSeconds: 0,
        runningSinceMs: prev.runningSinceMs !== null ? now : null,
      };
    });
  }, []);

  const setModeAndPreset = useCallback((mode: TimerMode, presetMinutes?: number): boolean => {
    const current = sessionRef.current;
    if (!current) return false;
    const now = Date.now();
    const nextPreset = Math.max(1, Math.round(presetMinutes ?? current.presetMinutes));
    const nextElapsed = computeTimerElapsedSeconds(current, now);
    if (mode === 'countdown' && nextElapsed >= nextPreset * 60) {
      return false;
    }
    setNowMs(now);
    setSession((prev) => {
      if (!prev) return prev;
      const latestElapsed = computeTimerElapsedSeconds(prev, now);
      if (mode === 'countdown' && latestElapsed >= nextPreset * 60) {
        return prev;
      }
      return {
        ...prev,
        mode,
        presetMinutes: nextPreset,
        accumulatedSeconds: latestElapsed,
        runningSinceMs: prev.runningSinceMs !== null ? now : null,
      };
    });
    return true;
  }, []);

  const setExpanded = useCallback((expanded: boolean) => {
    setSession((prev) => (prev ? { ...prev, expanded } : prev));
  }, []);

  const setScratchpad = useCallback((scratchpad: string) => {
    setSession((prev) => (prev ? { ...prev, scratchpad } : prev));
  }, []);

  const revealNotes = useCallback(() => {
    const now = Date.now();
    setNowMs(now);
    setSession((prev) => {
      if (!prev) return prev;
      const nextElapsed = computeTimerElapsedSeconds(prev, now);
      return {
        ...prev,
        accumulatedSeconds: nextElapsed,
        runningSinceMs: null,
        notesRevealed: true,
      };
    });
  }, []);

  const clearSession = useCallback(() => {
    setSession(null);
  }, []);

  return {
    session,
    elapsedSeconds,
    remainingSeconds,
    isRunning,
    isCountdownComplete,
    startSession,
    pause,
    resume,
    reset,
    setModeAndPreset,
    setExpanded,
    setScratchpad,
    revealNotes,
    clearSession,
  };
}
