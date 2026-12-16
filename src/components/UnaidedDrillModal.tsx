import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Lock,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import type { ActiveTimerSession, ResourceNodeRecord, StudyEffort, TimerMode } from '../types/lamca';
import { formatClockHMS, formatDuration, joinTopicPath } from '../lib/masteryEngine';
import { EFFORT_LABELS, inferEffortFromMinutes } from '../lib/studyCalendar';
import { COUNTDOWN_MINUTES } from '../lib/timer';

interface UnaidedDrillModalProps {
  session: ActiveTimerSession | null;
  resource: ResourceNodeRecord | null;
  skillName: string;
  subjectName: string | null;
  elapsedSeconds: number;
  remainingSeconds: number;
  isRunning: boolean;
  hideTimerClock: boolean;
  onToggleHideTimerClock: () => void;
  onPause: () => void;
  onResume: () => void;
  onReset: () => void;
  onSwitchPreset: (mode: TimerMode, presetMinutes: number) => void;
  onMinimize: () => void;
  onScratchpadChange: (text: string) => void;
  onRevealNotes: () => void;
  onDiscard: () => void;
  onLogTime: (durationMinutes: number, note: string, effort?: StudyEffort) => void;
}

const STUDIO_MODES: Array<{ label: string; mode: TimerMode }> = [
  { label: 'Count up', mode: 'stopwatch' },
  { label: `${COUNTDOWN_MINUTES}m countdown`, mode: 'countdown' },
];

const EFFORT_STYLES: Record<StudyEffort, string> = {
  light: 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] border-[var(--border-ink)]',
  steady: 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber)] border-[var(--border-ink)]',
  deep: 'bg-[var(--accent-coral-soft)] text-[var(--accent-coral)] border-[var(--border-ink)]',
};

export const UnaidedDrillModal: React.FC<UnaidedDrillModalProps> = ({
  session,
  resource,
  skillName,
  subjectName,
  elapsedSeconds,
  remainingSeconds,
  isRunning,
  hideTimerClock,
  onToggleHideTimerClock,
  onPause,
  onResume,
  onReset,
  onSwitchPreset,
  onMinimize,
  onScratchpadChange,
  onRevealNotes,
  onDiscard,
  onLogTime,
}) => {
  const [logMinutes, setLogMinutes] = useState(25);
  const [userEditedMinutes, setUserEditedMinutes] = useState(false);
  const [customEffort, setCustomEffort] = useState<StudyEffort | null>(null);
  const [sessionNote, setSessionNote] = useState('');

  useEffect(() => {
    setUserEditedMinutes(false);
    setCustomEffort(null);
  }, [session?.expanded, session?.resourceId, session?.startedAtIso]);

  const elapsedMinsRounded = Math.round(elapsedSeconds / 60);
  useEffect(() => {
    if (!session?.expanded || userEditedMinutes) return;
    setLogMinutes(
      elapsedMinsRounded >= 1
        ? elapsedMinsRounded
        : session.mode === 'countdown'
          ? session.presetMinutes
          : 15
    );
  }, [
    session?.expanded,
    session?.mode,
    session?.presetMinutes,
    session?.notesRevealed,
    elapsedMinsRounded,
    userEditedMinutes,
  ]);

  useEffect(() => {
    if (!session?.expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onMinimize();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [session?.expanded, onMinimize]);

  if (!session || !session.expanded || !resource) return null;

  const displayClock =
    session.mode === 'countdown'
      ? formatClockHMS(remainingSeconds)
      : formatClockHMS(elapsedSeconds);

  const selectedEffort = customEffort ?? inferEffortFromMinutes(logMinutes);

  const handleSubmitLog = (e: React.FormEvent) => {
    e.preventDefault();
    const safeMinutes = Math.max(1, Math.round(Number(logMinutes) || 0));
    onLogTime(
      safeMinutes,
      sessionNote.trim() || session.scratchpad.trim().slice(0, 140),
      customEffort ?? undefined
    );
    setSessionNote('');
    setCustomEffort(null);
  };

  return (
    <div
      data-testid="focus-studio-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Focus Studio: ${resource.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
    >
      <div className="w-full max-w-3xl max-h-[90vh] ink-card rounded-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--ink-muted)] truncate">
              {joinTopicPath(skillName, subjectName)}
            </div>
            <h2 className="font-display text-2xl leading-tight text-[var(--ink-primary)] truncate">
              {resource.name}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="focus-studio-minimize-btn"
              onClick={onMinimize}
              className="ink-btn inline-flex items-center gap-1.5 h-8 px-3 text-xs font-bold rounded-md"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Minimize</span>
            </button>
            <button
              type="button"
              onClick={onDiscard}
              aria-label="Discard session"
              title="Discard session without logging"
              className="p-1.5 text-[var(--ink-muted)] hover:text-[var(--accent-coral)] rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-[var(--bg-canvas)]">
          {/* Timer + Preset Switcher */}
          <div className="p-4 bg-[var(--bg-surface)] border-[1.5px] border-[var(--border-ink)] rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--accent-blue)]">
                  <Clock className="w-3.5 h-3.5" />
                  <span>
                    {session.mode === 'countdown'
                      ? `${session.presetMinutes}m countdown`
                      : 'Counting up'}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="focus-studio-hide-clock-btn"
                  aria-pressed={hideTimerClock}
                  onClick={onToggleHideTimerClock}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-bold rounded border border-[var(--border-subtle)] hover:border-[var(--border-ink)] bg-[var(--bg-surface-soft)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                >
                  {hideTimerClock ? (
                    <>
                      <Eye className="w-3 h-3 text-[var(--accent-blue)]" aria-hidden="true" />
                      <span>Show clock</span>
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3 h-3" aria-hidden="true" />
                      <span>Hide clock</span>
                    </>
                  )}
                </button>
              </div>
              <div
                data-testid="focus-studio-clock"
                className="font-mono tabular-nums text-4xl font-bold text-[var(--ink-primary)] tracking-tight"
              >
                {hideTimerClock ? '••:••' : displayClock}
              </div>
              <div className="text-xs text-[var(--ink-secondary)] font-mono tabular-nums">
                {hideTimerClock
                  ? isRunning
                    ? 'Clock hidden · Focusing'
                    : 'Clock hidden · Paused'
                  : `Elapsed: ${formatClockHMS(elapsedSeconds)}`}{' '}
                · Total on topic: {formatDuration(resource.timeSpentMinutes)}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {STUDIO_MODES.map((m) => {
                  const active = session.mode === m.mode;
                  const tooShort =
                    m.mode === 'countdown' &&
                    !active &&
                    elapsedSeconds >= COUNTDOWN_MINUTES * 60;
                  return (
                    <button
                      key={m.mode}
                      type="button"
                      disabled={tooShort}
                      aria-pressed={active}
                      onClick={() => {
                        if (!active) onSwitchPreset(m.mode, COUNTDOWN_MINUTES);
                      }}
                      className={`h-8 px-3 text-xs font-bold rounded-md border transition-colors disabled:opacity-40 ${
                        active
                          ? 'bg-[var(--accent-blue-soft)] border-[var(--border-ink)] text-[var(--accent-blue)]'
                          : 'bg-[var(--bg-surface-soft)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:border-[var(--border-ink)]'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={onPause}
                    className="ink-btn inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-bold rounded-md"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onResume}
                    className="ink-btn-primary inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-bold rounded-md"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Resume</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onReset}
                  className="ink-btn inline-flex items-center gap-1.5 h-9 px-3 text-xs font-bold rounded-md"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              </div>
            </div>
          </div>

          {/* Scratchpad + Reference Notes Recall Gate (Zero Milestones) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="focus-scratchpad"
                className="block font-display text-lg leading-none text-[var(--ink-primary)]"
              >
                Scratchpad (auto-saved)
              </label>
              <textarea
                id="focus-scratchpad"
                rows={7}
                value={session.scratchpad}
                onChange={(e) => onScratchpadChange(e.target.value)}
                placeholder="Write what you remember, work a practice problem, or jot down questions…"
                className="w-full px-3 py-2 text-xs notebook-ruled border-[1.5px] border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none resize-none"
              />
            </div>

            <div className="p-4 bg-[var(--bg-surface)] border-[1.5px] border-[var(--border-ink)] rounded-xl flex flex-col justify-between space-y-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-lg leading-none text-[var(--ink-primary)]">
                    Reference notes
                  </span>
                  {!session.notesRevealed && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-muted)]">
                      <Lock className="w-3 h-3" />
                      <span>Hidden while recalling</span>
                    </span>
                  )}
                </div>
                {session.notesRevealed ? (
                  <div className="text-xs text-[var(--ink-secondary)] whitespace-pre-wrap leading-relaxed max-h-44 overflow-y-auto">
                    {resource.referenceNotes.trim() || 'No notebook notes written yet.'}
                  </div>
                ) : (
                  <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                    Try recalling the core ideas in your scratchpad first, then reveal your notes to check what you missed.
                  </p>
                )}
              </div>

              {!session.notesRevealed && (
                <button
                  type="button"
                  data-testid="focus-studio-reveal-btn"
                  onClick={onRevealNotes}
                  className="ink-btn w-full inline-flex items-center justify-center gap-1.5 h-9 text-xs font-bold rounded-lg"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Reveal notes & check</span>
                </button>
              )}
            </div>
          </div>

          {/* Log Session Footer Form with 1-Tap Effort Selector */}
          <form
            onSubmit={handleSubmitLog}
            className="p-4 bg-[var(--bg-surface)] border-[1.5px] border-[var(--border-ink)] rounded-xl space-y-3"
          >
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label
                  htmlFor="focus-log-minutes"
                  className="block text-[11px] font-bold text-[var(--ink-secondary)] mb-1"
                >
                  Minutes
                </label>
                <input
                  id="focus-log-minutes"
                  data-testid="focus-studio-log-minutes"
                  type="number"
                  min="1"
                  required
                  value={logMinutes}
                  onChange={(e) => {
                    setUserEditedMinutes(true);
                    setLogMinutes(Number(e.target.value));
                  }}
                  className="w-24 h-9 px-2.5 text-sm font-mono font-bold bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] rounded-md text-[var(--ink-primary)] focus:outline-none"
                />
              </div>

              <div>
                <span className="block text-[11px] font-bold text-[var(--ink-secondary)] mb-1">
                  Effort {customEffort ? '(tagged)' : '(auto from time)'}
                </span>
                <div className="inline-flex items-center gap-1">
                  {(['light', 'steady', 'deep'] as StudyEffort[]).map((level) => {
                    const active = selectedEffort === level;
                    return (
                      <button
                        key={level}
                        type="button"
                        onClick={() => setCustomEffort(level)}
                        className={`h-9 px-2.5 rounded-md text-xs font-bold border transition-colors ${
                          active
                            ? EFFORT_STYLES[level]
                            : 'bg-[var(--bg-surface-soft)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                        }`}
                      >
                        {EFFORT_LABELS[level]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex-1 min-w-[180px]">
                <label
                  htmlFor="focus-log-note"
                  className="block text-[11px] font-bold text-[var(--ink-secondary)] mb-1"
                >
                  Quick note (optional)
                </label>
                <input
                  id="focus-log-note"
                  type="text"
                  value={sessionNote}
                  onChange={(e) => setSessionNote(e.target.value)}
                  placeholder="What did you cover?"
                  className="w-full h-9 px-2.5 text-xs bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] focus:border-[var(--border-ink)] rounded-md text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                data-testid="focus-studio-submit-log-btn"
                className="ink-btn-primary inline-flex items-center justify-center gap-1.5 h-9 px-4 text-xs font-bold rounded-lg shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Log session</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
