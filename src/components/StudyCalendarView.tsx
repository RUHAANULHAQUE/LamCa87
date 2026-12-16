import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  BookOpen,
  ExternalLink,
  Compass,
  Plus,
  Clock,
  Sparkles,
  Calendar as CalendarIcon,
} from 'lucide-react';
import type {
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  SkillNodeRecord,
  StudyEffort,
  SubjectNodeRecord,
} from '../types/lamca';
import { formatDuration, localDateKey } from '../lib/masteryEngine';
import {
  buildCalendarMonth,
  collectSessionsByDate,
  computeCalendarMonthStats,
  EFFORT_DESCRIPTIONS,
  EFFORT_LABELS,
  formatCalendarDayHeading,
  formatCalendarMonthTitle,
  inferEffortFromMinutes,
  nextEffortLevel,
  type CalendarDayCell,
  type CalendarSessionItem,
} from '../lib/studyCalendar';

interface StudyCalendarViewProps {
  skills: SkillNodeRecord[];
  subjects: SubjectNodeRecord[];
  resources: ResourceNodeRecord[];
  activeTabId: string;
  documents: ResourcePdfIndexRecord[];
  hasDockedTimer?: boolean;
  onUpdateSessionEffort: (resourceId: string, logId: string, effort: StudyEffort) => void;
  onLogSessionForDay: (
    resourceId: string,
    minutes: number,
    effort: StudyEffort,
    note: string,
    dateKey: string
  ) => void;
  onOpenPdf: (doc: ResourcePdfIndexRecord, pageNumber: number, resourceId?: string) => void;
  onOpenResourceOnMap: (nodeId: string) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const EFFORT_STYLES: Record<
  StudyEffort,
  {
    cellBg: string;
    tagBg: string;
    tagText: string;
    swatch: string;
  }
> = {
  light: {
    cellBg: 'bg-[var(--accent-sage-soft)]/70',
    tagBg: 'bg-[var(--accent-sage-soft)]',
    tagText: 'text-[var(--accent-sage)]',
    swatch: 'bg-[var(--accent-sage)]',
  },
  steady: {
    cellBg: 'bg-[var(--accent-amber-soft)]/80',
    tagBg: 'bg-[var(--accent-amber-soft)]',
    tagText: 'text-[var(--accent-amber)]',
    swatch: 'bg-[var(--accent-amber)]',
  },
  deep: {
    cellBg: 'bg-[var(--accent-coral-soft)]/85',
    tagBg: 'bg-[var(--accent-coral-soft)]',
    tagText: 'text-[var(--accent-coral)]',
    swatch: 'bg-[var(--accent-coral)]',
  },
};

function formatTimeOfDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export const StudyCalendarView: React.FC<StudyCalendarViewProps> = ({
  skills,
  subjects,
  resources,
  activeTabId,
  documents,
  hasDockedTimer = false,
  onUpdateSessionEffort,
  onLogSessionForDay,
  onOpenPdf,
  onOpenResourceOnMap,
}) => {
  const [now, setNow] = useState(() => new Date());
  const todayKey = useMemo(() => localDateKey(now), [now]);

  // Refresh "today" highlight automatically if Lamca stays open past midnight.
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = new Date();
      if (localDateKey(current) !== localDateKey(now)) {
        setNow(current);
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [now]);

  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth());
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);

  // Quick-add session state for the selected day
  const [addingSession, setAddingSession] = useState(false);
  const [draftResourceId, setDraftResourceId] = useState('');
  const [draftMinutesText, setDraftMinutesText] = useState('25');
  const [draftEffort, setDraftEffort] = useState<StudyEffort | null>(null);
  const [draftNote, setDraftNote] = useState('');

  const parsedDraftMinutes = useMemo(() => {
    const num = Number(draftMinutesText);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.min(600, Math.round(num));
  }, [draftMinutesText]);

  const tabResources = useMemo(
    () => resources.filter((r) => r.tabId === activeTabId),
    [resources, activeTabId]
  );

  const resourceById = useMemo(
    () => new Map(tabResources.map((r) => [r.id, r])),
    [tabResources]
  );

  useEffect(() => {
    if (draftResourceId && !resourceById.has(draftResourceId)) {
      setDraftResourceId(tabResources[0]?.id ?? '');
    }
  }, [activeTabId, draftResourceId, resourceById, tabResources]);

  const docsById = useMemo(
    () => new Map(documents.map((d) => [d.id, d])),
    [documents]
  );

  const docsByResourceId = useMemo(() => {
    const map = new Map<string, ResourcePdfIndexRecord[]>();
    for (const d of documents) {
      if (!d.resourceId) continue;
      const list = map.get(d.resourceId) ?? [];
      list.push(d);
      map.set(d.resourceId, list);
    }
    return map;
  }, [documents]);

  const allSessionsByDate = useMemo(
    () => collectSessionsByDate(skills, subjects, resources, activeTabId),
    [skills, subjects, resources, activeTabId]
  );

  const cells = useMemo(
    () => buildCalendarMonth(skills, subjects, resources, activeTabId, viewYear, viewMonth, now),
    [skills, subjects, resources, activeTabId, viewYear, viewMonth, now]
  );

  const stats = useMemo(() => computeCalendarMonthStats(cells), [cells]);

  const selectedCell: CalendarDayCell = useMemo(() => {
    const found = cells.find((c) => c.dateKey === selectedDateKey);
    if (found) return found;
    // Keep showing the selected day's real sessions even while browsing a different month.
    const [y, m, d] = selectedDateKey.split('-').map(Number);
    const sessions = allSessionsByDate.get(selectedDateKey) ?? [];
    const totalMinutes = sessions.reduce((sum, s) => sum + s.durationMinutes, 0);
    const effort: StudyEffort | 'none' =
      sessions.length === 0 || totalMinutes <= 0
        ? 'none'
        : sessions.some((s) => s.effort === 'deep')
        ? 'deep'
        : sessions.some((s) => s.effort === 'steady')
        ? 'steady'
        : 'light';
    return {
      dateKey: selectedDateKey,
      year: y || viewYear,
      month: m ? m - 1 : viewMonth,
      dayOfMonth: d || 1,
      isCurrentMonth: false,
      isToday: selectedDateKey === todayKey,
      totalMinutes,
      sessionCount: sessions.length,
      effort,
      sessions,
    };
  }, [cells, allSessionsByDate, selectedDateKey, viewYear, viewMonth, todayKey]);

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    setSelectedDateKey(todayKey);
  };

  /** Resolves the best PDF or external link to resume for a given session. */
  const resolveResumeTarget = (session: CalendarSessionItem) => {
    // 1. Explicit PDF recorded on the session
    if (session.docContext?.docId) {
      const exactDoc = docsById.get(session.docContext.docId);
      if (exactDoc) {
        return {
          kind: 'pdf' as const,
          doc: exactDoc,
          pageNumber: exactDoc.lastPageNumber ?? session.docContext.pageNumber ?? 1,
          label: exactDoc.fileName,
        };
      }
    }
    // 2. Explicit external URL recorded on the session
    if (session.docContext?.externalUrl) {
      return {
        kind: 'external' as const,
        url: session.docContext.externalUrl,
        label: session.docContext.docTitle || 'Open study link',
      };
    }
    // 3. Fallback: Resource's most recently opened PDF, or its first attached PDF
    const res = resourceById.get(session.resourceId);
    const attachedPdfs = docsByResourceId.get(session.resourceId) ?? [];
    if (res?.lastDocId) {
      const lastPdf = docsById.get(res.lastDocId);
      if (lastPdf) {
        return {
          kind: 'pdf' as const,
          doc: lastPdf,
          pageNumber: lastPdf.lastPageNumber ?? 1,
          label: lastPdf.fileName,
        };
      }
    }
    if (attachedPdfs.length > 0) {
      const sorted = [...attachedPdfs].sort((a, b) =>
        (b.lastOpenedAt ?? b.uploadedAt).localeCompare(a.lastOpenedAt ?? a.uploadedAt)
      );
      const firstPdf = sorted[0];
      return {
        kind: 'pdf' as const,
        doc: firstPdf,
        pageNumber: firstPdf.lastPageNumber ?? 1,
        label: firstPdf.fileName,
      };
    }
    // 4. Fallback: Resource's first external link
    if (res && res.links.length > 0) {
      const firstLink = res.links[0];
      return {
        kind: 'external' as const,
        url: firstLink.url,
        label: firstLink.title,
      };
    }
    return null;
  };

  const handleAddSessionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const chosenResId = draftResourceId || tabResources[0]?.id;
    const mins = Math.max(1, Math.min(600, parsedDraftMinutes || 1));
    if (!chosenResId || parsedDraftMinutes <= 0) return;
    const resolvedEffort = draftEffort ?? inferEffortFromMinutes(mins);
    onLogSessionForDay(chosenResId, mins, resolvedEffort, draftNote.trim(), selectedDateKey);
    setDraftNote('');
    setDraftEffort(null);
    setDraftMinutesText('25');
    setAddingSession(false);
  };

  const resolvedDraftEffort = draftEffort ?? inferEffortFromMinutes(parsedDraftMinutes || 25);

  return (
    <div
      data-testid="study-calendar-view"
      className={`w-full h-full overflow-y-auto notebook-paper ${
        hasDockedTimer ? 'pb-24' : 'pb-8'
      }`}
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 flex flex-col lg:flex-row gap-6 items-start">
        {/* Left: Monthly Notebook Calendar */}
        <section
          aria-label="Monthly study calendar"
          className="flex-1 w-full min-w-0 ink-card rounded-xl p-4 sm:p-5 space-y-4"
        >
          {/* Calendar Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <CalendarIcon className="w-5 h-5 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />
              <h1 className="font-display text-2xl sm:text-3xl leading-none text-[var(--ink-primary)] tracking-wide">
                {formatCalendarMonthTitle(viewYear, viewMonth)}
              </h1>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={goPrevMonth}
                aria-label="Previous month"
                className="ink-btn h-8 w-8 rounded-md inline-flex items-center justify-center"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={goToday}
                className="ink-btn h-8 px-3 rounded-md text-xs font-bold"
              >
                Today
              </button>
              <button
                type="button"
                onClick={goNextMonth}
                aria-label="Next month"
                className="ink-btn h-8 w-8 rounded-md inline-flex items-center justify-center"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Month Summary & Accessible Effort Legend */}
          <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-xs">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[var(--ink-secondary)]">
              <span className="font-mono font-semibold text-[var(--ink-primary)] tabular-nums">
                {stats.totalMinutes > 0 ? formatDuration(stats.totalMinutes) : '0m'}
              </span>
              <span>studied</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-[var(--ink-primary)] tabular-nums">
                {stats.activeDays}
              </span>
              <span>{stats.activeDays === 1 ? 'day' : 'days'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-[var(--ink-primary)] tabular-nums">
                {stats.sessionCount}
              </span>
              <span>{stats.sessionCount === 1 ? 'session' : 'sessions'}</span>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-[var(--ink-secondary)]">
              <span className="inline-flex items-center gap-1.5" title={EFFORT_DESCRIPTIONS.light}>
                <span className="w-3 h-3 rounded-[4px] border border-[var(--border-ink)] bg-[var(--accent-sage)]" />
                <span>Light (&lt;20m)</span>
              </span>
              <span className="inline-flex items-center gap-1.5" title={EFFORT_DESCRIPTIONS.steady}>
                <span className="w-3 h-3 rounded-[4px] border border-[var(--border-ink)] bg-[var(--accent-amber)]" />
                <span>Steady (20–50m)</span>
              </span>
              <span className="inline-flex items-center gap-1.5" title={EFFORT_DESCRIPTIONS.deep}>
                <span className="w-3 h-3 rounded-[4px] border border-[var(--border-ink)] bg-[var(--accent-coral)]" />
                <span>Deep (&gt;50m)</span>
              </span>
            </div>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-1.5 text-center">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="py-1 font-display text-sm tracking-wide text-[var(--ink-secondary)]"
              >
                {day}
              </div>
            ))}
          </div>

          {/* 6x7 Day Cells */}
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {cells.map((cell) => {
              const isSelected = cell.dateKey === selectedDateKey;
              const hasStudy = cell.totalMinutes > 0 && cell.effort !== 'none';
              const effortStyle = hasStudy && cell.effort !== 'none' ? EFFORT_STYLES[cell.effort] : null;
              const topTopic = cell.sessions[0]?.resourceName;

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  data-testid={`calendar-day-${cell.dateKey}`}
                  onClick={() => {
                    setSelectedDateKey(cell.dateKey);
                    if (!cell.isCurrentMonth) {
                      setViewYear(cell.year);
                      setViewMonth(cell.month);
                    }
                  }}
                  aria-pressed={isSelected}
                  aria-label={`${formatCalendarDayHeading(cell.dateKey)}, ${
                    cell.totalMinutes > 0
                      ? `${formatDuration(cell.totalMinutes)}, ${
                          cell.effort !== 'none' ? EFFORT_LABELS[cell.effort] : ''
                        } effort`
                      : 'no study logged'
                  }`}
                  className={`relative min-h-[76px] sm:min-h-[88px] p-1.5 sm:p-2 rounded-lg text-left flex flex-col justify-between transition-all cursor-pointer border ${
                    isSelected
                      ? 'border-[2px] border-[var(--border-ink)] shadow-[var(--shadow-ink)] -translate-y-0.5'
                      : 'border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                  } ${
                    effortStyle
                      ? effortStyle.cellBg
                      : cell.isCurrentMonth
                        ? 'bg-[var(--bg-surface)]'
                        : 'bg-[var(--bg-surface-soft)]/50 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`font-mono text-xs font-bold tabular-nums leading-none ${
                        cell.isToday
                          ? 'px-1.5 py-0.5 rounded bg-[var(--accent-blue)] text-white dark:text-[#11151C]'
                          : 'text-[var(--ink-primary)]'
                      }`}
                    >
                      {cell.dayOfMonth}
                    </span>
                    {hasStudy && cell.effort !== 'none' && (
                      <span
                        className={`text-[10px] font-bold uppercase tracking-tight ${
                          EFFORT_STYLES[cell.effort].tagText
                        }`}
                      >
                        {EFFORT_LABELS[cell.effort]}
                      </span>
                    )}
                  </div>

                  {hasStudy ? (
                    <div className="space-y-0.5 mt-1 min-w-0">
                      <div className="font-mono text-xs font-bold tabular-nums text-[var(--ink-primary)]">
                        {formatDuration(cell.totalMinutes)}
                      </div>
                      {topTopic && (
                        <div className="text-[11px] text-[var(--ink-secondary)] truncate leading-tight">
                          {topTopic}
                          {cell.sessions.length > 1 ? ` +${cell.sessions.length - 1}` : ''}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[10px] text-[var(--ink-muted)]/60 font-mono">—</div>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Right: Selected Day Notebook Page */}
        <aside
          data-testid="calendar-day-detail"
          aria-label="Selected day study log"
          className="w-full lg:w-[390px] shrink-0 ink-card rounded-xl p-4 sm:p-5 space-y-4"
        >
          {/* Day Heading */}
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--ink-muted)]">
                {selectedCell.isToday ? 'Today’s notebook page' : 'Study log'}
              </div>
              <h2 className="font-display text-2xl leading-tight text-[var(--ink-primary)] mt-0.5">
                {formatCalendarDayHeading(selectedCell.dateKey)}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-secondary)]">
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-[var(--ink-primary)] tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
                  {selectedCell.totalMinutes > 0
                    ? formatDuration(selectedCell.totalMinutes)
                    : 'No time logged'}
                </span>
                {selectedCell.effort !== 'none' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-bold ${EFFORT_STYLES[selectedCell.effort].tagText}`}
                    >
                      {EFFORT_LABELS[selectedCell.effort]} effort day
                    </span>
                  </>
                )}
              </div>
            </div>

            {tabResources.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setAddingSession((v) => !v);
                  if (!draftResourceId && tabResources[0]) {
                    setDraftResourceId(tabResources[0].id);
                  }
                }}
                className="ink-btn h-8 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Log</span>
              </button>
            )}
          </div>

          {/* Inline Quick Log Form for Selected Day */}
          {addingSession && tabResources.length > 0 && (
            <form
              onSubmit={handleAddSessionSubmit}
              className="p-3 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-ink)] space-y-2.5"
            >
              <div className="text-xs font-bold text-[var(--ink-primary)]">
                Add study time for {formatCalendarDayHeading(selectedCell.dateKey)}
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                  What did you study?
                </span>
                <select
                  value={draftResourceId || tabResources[0]?.id || ''}
                  onChange={(e) => setDraftResourceId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-ink)] text-xs font-semibold text-[var(--ink-primary)] focus:outline-none"
                >
                  {tabResources.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-center gap-2">
                <label className="flex-1 space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                    Minutes
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={600}
                    value={draftMinutesText}
                    onChange={(e) => setDraftMinutesText(e.target.value)}
                    onBlur={() => {
                      const trimmed = draftMinutesText.trim();
                      if (!trimmed) {
                        setDraftMinutesText('25');
                        return;
                      }
                      const clamped = Math.max(1, Math.min(600, Math.round(Number(trimmed) || 1)));
                      setDraftMinutesText(String(clamped));
                    }}
                    className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-ink)] font-mono text-xs font-semibold text-[var(--ink-primary)] focus:outline-none"
                  />
                </label>

                <div className="space-y-1">
                  <span className="block text-[11px] font-semibold text-[var(--ink-secondary)]">
                    Effort (1-tap)
                  </span>
                  <div className="inline-flex items-center gap-1">
                    {(['light', 'steady', 'deep'] as StudyEffort[]).map((level) => {
                      const active = resolvedDraftEffort === level;
                      return (
                        <button
                          key={level}
                          type="button"
                          onClick={() => setDraftEffort(level)}
                          className={`h-9 px-2 rounded-md text-xs font-bold border transition-colors ${
                            active
                              ? `${EFFORT_STYLES[level].tagBg} ${EFFORT_STYLES[level].tagText} border-[var(--border-ink)]`
                              : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                          }`}
                        >
                          {EFFORT_LABELS[level]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <input
                type="text"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="Quick note (optional) — e.g. finished practice problems"
                className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--border-ink)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
              />

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAddingSession(false)}
                  className="h-8 px-3 text-xs font-semibold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="ink-btn-primary h-8 px-3.5 rounded-md text-xs font-bold"
                >
                  Save session
                </button>
              </div>
            </form>
          )}

          {/* Sessions List */}
          {selectedCell.sessions.length === 0 ? (
            <div className="py-8 text-center space-y-3">
              <div className="mx-auto w-10 h-10 rounded-full bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--ink-primary)]">
                  A quiet day on the calendar
                </p>
                <p className="text-xs text-[var(--ink-secondary)] leading-relaxed max-w-xs mx-auto">
                  Rest days count too. When you study with the timer or log time on a topic, it shows up here with a direct link back to your doc.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {selectedCell.sessions.map((session) => {
                const resume = resolveResumeTarget(session);
                const effortStyle = EFFORT_STYLES[session.effort];

                return (
                  <article
                    key={session.logId}
                    data-testid={`calendar-session-${session.logId}`}
                    className="p-3.5 rounded-lg bg-[var(--bg-surface-soft)]/70 border border-[var(--border-subtle)] space-y-2.5"
                  >
                    {/* Topic Breadcrumb + Duration */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-[var(--ink-muted)] truncate">
                          {session.skillName}
                          {session.subjectName ? ` / ${session.subjectName}` : ''}
                          {formatTimeOfDay(session.timestamp)
                            ? ` · ${formatTimeOfDay(session.timestamp)}`
                            : ''}
                        </div>
                        <h3 className="text-sm font-bold text-[var(--ink-primary)] leading-snug mt-0.5 break-words">
                          {session.resourceName}
                        </h3>
                      </div>

                      <span className="font-mono text-sm font-bold tabular-nums text-[var(--ink-primary)] shrink-0">
                        {formatDuration(session.durationMinutes)}
                      </span>
                    </div>

                    {/* 1-Tap Effort Tag (cycles Light -> Steady -> Deep) */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid={`effort-toggle-${session.logId}`}
                        onClick={() =>
                          onUpdateSessionEffort(
                            session.resourceId,
                            session.logId,
                            nextEffortLevel(session.effort)
                          )
                        }
                        title="Tap to change effort tag (Light → Steady → Deep)"
                        className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--border-ink)] text-xs font-bold transition-transform hover:-translate-y-0.5 cursor-pointer ${effortStyle.tagBg} ${effortStyle.tagText}`}
                      >
                        <span className={`w-2 h-2 rounded-full ${effortStyle.swatch}`} aria-hidden="true" />
                        <span>{EFFORT_LABELS[session.effort]} effort</span>
                        <span className="text-[10px] font-normal opacity-80">
                          ({session.isCustomEffort ? 'tap to change' : 'auto · tap'})
                        </span>
                      </button>
                    </div>

                    {/* Session Note */}
                    {session.note && (
                      <p className="text-xs text-[var(--ink-secondary)] leading-relaxed whitespace-pre-wrap">
                        “{session.note}”
                      </p>
                    )}

                    {/* Prominent Resume Doc & Map Actions */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {resume?.kind === 'pdf' && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenPdf(resume.doc, resume.pageNumber, session.resourceId)
                          }
                          className="ink-btn-primary h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1.5 max-w-full"
                        >
                          <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            Resume p.{resume.pageNumber} · {resume.label}
                          </span>
                        </button>
                      )}

                      {resume?.kind === 'external' && (
                        <a
                          href={resume.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ink-btn-primary h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1.5 max-w-full"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">Open {resume.label}</span>
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={() => onOpenResourceOnMap(session.nodeId)}
                        className="ink-btn h-8 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Compass className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
                        <span>Open on Map</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
