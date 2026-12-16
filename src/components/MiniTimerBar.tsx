import React from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Hourglass,
  Maximize2,
  Pause,
  Play,
  TimerReset,
  X,
} from 'lucide-react';
import type { ActiveTimerSession, ResourceNodeRecord } from '../types/lamca';
import { formatClockHMS } from '../lib/masteryEngine';
import { COUNTDOWN_MINUTES } from '../lib/timer';

interface MiniTimerBarProps {
  session: ActiveTimerSession | null;
  resource: ResourceNodeRecord | null;
  resourceColor?: string;
  elapsedSeconds: number;
  remainingSeconds: number;
  isRunning: boolean;
  hideTimerClock: boolean;
  onToggleHideTimerClock: () => void;
  onPause: () => void;
  onResume: () => void;
  onExpand: () => void;
  onCountdown: () => void;
  onCountUp: () => void;
  onFinishAndLog: () => void;
  onDiscard: () => void;
  onJumpToResource: () => void;
}

export const MiniTimerBar: React.FC<MiniTimerBarProps> = ({
  session,
  resource,
  resourceColor = '#1D4ED8',
  elapsedSeconds,
  remainingSeconds,
  isRunning,
  hideTimerClock,
  onToggleHideTimerClock,
  onPause,
  onResume,
  onExpand,
  onCountdown,
  onCountUp,
  onFinishAndLog,
  onDiscard,
  onJumpToResource,
}) => {
  if (!session || session.expanded || !resource) return null;

  const isCountdown = session.mode === 'countdown';
  const displayClock = isCountdown
    ? formatClockHMS(remainingSeconds)
    : formatClockHMS(elapsedSeconds);
  const modeBadge = isCountdown ? `${session.presetMinutes}m countdown` : 'Counting up';
  const timesUp = isCountdown && !isRunning && remainingSeconds === 0;
  const countdownTooShort = elapsedSeconds >= COUNTDOWN_MINUTES * 60;

  return (
    <div
      data-testid="dockable-mini-timer-bar"
      role="region"
      aria-label="Active Study Timer"
      className="fixed bottom-3 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,720px)] px-3.5 py-2 ink-card rounded-xl flex items-center justify-between gap-3"
    >
      {/* Left: Resource identity */}
      <button
        type="button"
        onClick={onJumpToResource}
        className="flex items-center gap-2.5 min-w-0 text-left group"
      >
        <span
          className="w-3 h-3 rounded-full border border-[var(--border-ink)] shrink-0"
          style={{ backgroundColor: resourceColor }}
          aria-hidden="true"
        />
        <div className="min-w-0">
          <div className="text-sm font-bold text-[var(--ink-primary)] truncate group-hover:text-[var(--accent-blue)]">
            {resource.name}
          </div>
          <div className="text-xs text-[var(--ink-secondary)]">
            {modeBadge} ·{' '}
            {isRunning
              ? 'Studying'
              : timesUp
                ? "Time's up"
                : session.pausedAfterGapMinutes
                  ? `Paused after gap (${session.pausedAfterGapMinutes}m)`
                  : 'Paused'}
          </div>
        </div>
      </button>

      {/* Center: Live Clock + Hide/Show Clock Toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div
          data-testid="mini-timer-clock"
          className="font-mono tabular-nums text-lg font-bold text-[var(--ink-primary)] tracking-tight shrink-0"
          aria-live={hideTimerClock ? 'off' : 'polite'}
        >
          {hideTimerClock ? '••:••' : displayClock}
        </div>
        <button
          type="button"
          data-testid="mini-timer-hide-clock-btn"
          aria-pressed={hideTimerClock}
          onClick={onToggleHideTimerClock}
          aria-label={hideTimerClock ? 'Show ticking timer numbers' : 'Hide ticking timer numbers'}
          title={hideTimerClock ? 'Show ticking timer numbers' : 'Hide ticking timer numbers'}
          className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)] transition-colors"
        >
          {hideTimerClock ? (
            <Eye className="w-4 h-4 text-[var(--accent-blue)]" aria-hidden="true" />
          ) : (
            <EyeOff className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Right: Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        {isCountdown ? (
          <button
            type="button"
            data-testid="mini-timer-countup-btn"
            onClick={onCountUp}
            title="Count up instead, keeping the time so far"
            className="ink-btn inline-flex items-center gap-1 h-8 px-2 text-[11px] font-bold rounded-md"
          >
            <TimerReset className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Count up</span>
          </button>
        ) : (
          <button
            type="button"
            data-testid="mini-timer-countdown-btn"
            onClick={onCountdown}
            disabled={countdownTooShort}
            title={
              countdownTooShort
                ? `This session is already longer than ${COUNTDOWN_MINUTES} minutes`
                : `Switch to a ${COUNTDOWN_MINUTES}-minute countdown`
            }
            className="ink-btn inline-flex items-center gap-1 h-8 px-2 text-[11px] font-bold rounded-md disabled:opacity-40"
          >
            <Hourglass className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{COUNTDOWN_MINUTES}m</span>
          </button>
        )}

        {isRunning ? (
          <button
            type="button"
            data-testid="mini-timer-pause-btn"
            onClick={onPause}
            aria-label="Pause study timer"
            className="ink-btn inline-flex items-center justify-center h-8 w-8 rounded-md"
          >
            <Pause className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            data-testid="mini-timer-resume-btn"
            onClick={onResume}
            aria-label="Resume study timer"
            className="ink-btn-primary inline-flex items-center justify-center h-8 w-8 rounded-md"
          >
            <Play className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          type="button"
          data-testid="mini-timer-expand-btn"
          onClick={onExpand}
          className="ink-btn inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-bold rounded-md"
        >
          <Maximize2 className="w-3 h-3" />
          <span className="hidden sm:inline">Focus</span>
        </button>

        <button
          type="button"
          data-testid="mini-timer-finish-btn"
          onClick={onFinishAndLog}
          className="ink-btn-primary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-bold rounded-md"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Finish & Log</span>
        </button>

        <button
          type="button"
          onClick={onDiscard}
          aria-label="Discard study timer"
          title="Discard timer without logging"
          className="p-1 text-[var(--ink-muted)] hover:text-[var(--accent-coral)] rounded"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
