import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  PenTool,
  Trash2,
} from 'lucide-react';
import type {
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  SketchStroke,
  SkillNodeRecord,
  SubjectNodeRecord,
  ThemeMode,
  TimeLogDocContext,
  TimeLogSource,
} from '../types/lamca';
import {
  buildCalendarMonth,
  computeCalendarMonthStats,
  formatCalendarDayHeading,
  formatCalendarMonthTitle,
  type CalendarDayCell,
  type CalendarSessionItem,
} from '../lib/studyCalendar';
import { formatDuration, joinTopicPath, localDateKey } from '../lib/masteryEngine';
import { DrawSessionModal } from './DrawSessionModal';
import { SketchMarkThumb } from './SketchMarkThumb';

interface StudyCalendarViewProps {
  tabId: string;
  theme: ThemeMode;
  skills: SkillNodeRecord[];
  subjects: SubjectNodeRecord[];
  resources: ResourceNodeRecord[];
  documents: ResourcePdfIndexRecord[];
  onLogSession: (
    resourceId: string,
    durationMinutes: number,
    source: TimeLogSource,
    note?: string,
    options?: {
      announce?: boolean;
      docContext?: TimeLogDocContext;
      timestampIso?: string;
      sketchMark?: SketchStroke[];
    }
  ) => void;
  onRemoveLog: (resourceId: string, logId: string) => void;
  onOpenResourceOnMap: (nodeId: string) => void;
  onOpenPdfDoc: (doc: ResourcePdfIndexRecord, pageNumber: number, resourceId?: string) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const StudyCalendarView: React.FC<StudyCalendarViewProps> = ({
  tabId,
  theme,
  skills,
  subjects,
  resources,
  documents,
  onLogSession,
  onRemoveLog,
  onOpenResourceOnMap,
  onOpenPdfDoc,
}) => {
  const today = useMemo(() => new Date(), []);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => localDateKey(today));
  const [drawModalDateKey, setDrawModalDateKey] = useState<string | null>(null);

  const tabResources = useMemo(
    () =>
      resources
        .filter((r) => r.tabId === tabId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [resources, tabId]
  );

  const cells = useMemo(
    () => buildCalendarMonth(skills, subjects, resources, tabId, viewYear, viewMonth, today),
    [skills, subjects, resources, tabId, viewYear, viewMonth, today]
  );

  const stats = useMemo(() => computeCalendarMonthStats(cells), [cells]);

  const selectedCell: CalendarDayCell | undefined = useMemo(
    () => cells.find((c) => c.dateKey === selectedDateKey),
    [cells, selectedDateKey]
  );

  const docById = useMemo(() => new Map(documents.map((d) => [d.id, d])), [documents]);
  const resourceById = useMemo(() => new Map(resources.map((r) => [r.id, r])), [resources]);

  const goPrevMonth = () => {
    const prev = new Date(viewYear, viewMonth - 1, 1, 12);
    setViewYear(prev.getFullYear());
    setViewMonth(prev.getMonth());
  };

  const goNextMonth = () => {
    const next = new Date(viewYear, viewMonth + 1, 1, 12);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const goToday = () => {
    const now = new Date();
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    setSelectedDateKey(localDateKey(now));
  };

  const handleDayCellClick = (cell: CalendarDayCell) => {
    setSelectedDateKey(cell.dateKey);
    if (!cell.isCurrentMonth) {
      setViewYear(cell.year);
      setViewMonth(cell.month);
    }
    // Clicking an empty day opens the Draw-to-Mark popup pad right away
    if (cell.sessions.length === 0 && tabResources.length > 0) {
      setDrawModalDateKey(cell.dateKey);
    }
  };

  const handleSaveDrawnSession = (payload: {
    dateKey: string;
    resourceId: string;
    durationMinutes: number;
    note: string;
    sketchMark: SketchStroke[];
  }) => {
    const parts = payload.dateKey.split('-').map(Number);
    const localMidday =
      parts.length === 3
        ? new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0)
        : new Date();
    const res = resourceById.get(payload.resourceId);
    let docContext: TimeLogDocContext | undefined;
    if (res?.lastDocId) {
      if (res.lastDocId.startsWith('pdf:')) {
        const pdf = docById.get(res.lastDocId.slice(4));
        if (pdf) {
          docContext = {
            docId: pdf.id,
            docTitle: pdf.fileName,
            pageNumber: pdf.lastPageNumber ?? 1,
          };
        }
      } else if (res.lastDocId.startsWith('ext:')) {
        const linkId = res.lastDocId.split(':')[2];
        const link = res.links.find((l) => l.id === linkId);
        if (link) {
          docContext = { docTitle: link.title, externalUrl: link.url };
        }
      }
    }
    const source: TimeLogSource = payload.sketchMark.length > 0 ? 'drawn' : 'manual';
    onLogSession(payload.resourceId, payload.durationMinutes, source, payload.note, {
      announce: true,
      docContext,
      timestampIso: localMidday.toISOString(),
      sketchMark: payload.sketchMark.length > 0 ? payload.sketchMark : undefined,
    });
  };

  const resolveResumeTarget = (session: CalendarSessionItem) => {
    if (session.docContext?.docId) {
      const pdf = docById.get(session.docContext.docId);
      if (pdf) {
        return {
          kind: 'pdf' as const,
          label: `${pdf.fileName}${session.docContext.pageNumber ? ` · p.${session.docContext.pageNumber}` : ''}`,
          pdf,
          pageNumber: session.docContext.pageNumber ?? pdf.lastPageNumber ?? 1,
        };
      }
    }
    if (session.docContext?.externalUrl) {
      return {
        kind: 'url' as const,
        label: session.docContext.docTitle || 'Open link',
        url: session.docContext.externalUrl,
      };
    }
    const resPdf = documents.find((d) => d.resourceId === session.resourceId);
    if (resPdf) {
      return {
        kind: 'pdf' as const,
        label: `${resPdf.fileName}${resPdf.lastPageNumber ? ` · p.${resPdf.lastPageNumber}` : ''}`,
        pdf: resPdf,
        pageNumber: resPdf.lastPageNumber ?? 1,
      };
    }
    const res = resourceById.get(session.resourceId);
    if (res && res.links.length > 0) {
      return {
        kind: 'url' as const,
        label: res.links[0].title,
        url: res.links[0].url,
      };
    }
    return null;
  };

  const selectedSessions = selectedCell?.sessions ?? [];
  const selectedDayMinutes = selectedCell?.totalMinutes ?? 0;

  return (
    <div
      data-testid="study-calendar-view"
      className="flex-1 min-w-0 h-full paper-grid-bg overflow-y-auto"
    >
      <div className="max-w-7xl mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_370px] gap-5 items-start">
        {/* Left: Month Calendar Grid */}
        <section
          aria-label="Monthly Study Calendar"
          className="ink-card rounded-xl bg-[var(--bg-surface)] overflow-hidden"
        >
          {/* Calendar Header */}
          <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <CalendarDays className="w-5 h-5 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />
              <h1 className="font-display text-2xl sm:text-3xl leading-none text-[var(--ink-primary)]">
                {formatCalendarMonthTitle(viewYear, viewMonth)}
              </h1>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={goPrevMonth}
                aria-label="Previous month"
                className="ink-btn h-8 w-8 rounded-lg inline-flex items-center justify-center"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={goToday}
                className="ink-btn h-8 px-3 rounded-lg text-xs font-bold"
              >
                Today
              </button>
              <button
                type="button"
                onClick={goNextMonth}
                aria-label="Next month"
                className="ink-btn h-8 w-8 rounded-lg inline-flex items-center justify-center"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Month Summary Strip */}
          <div className="px-4 sm:px-5 py-2.5 bg-[var(--bg-surface-soft)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <span className="text-[var(--ink-muted)] font-semibold">Studied: </span>
                <span className="font-mono tabular-nums font-bold text-[var(--ink-primary)]">
                  {formatDuration(stats.totalMinutes)}
                </span>
              </div>
              <div>
                <span className="text-[var(--ink-muted)] font-semibold">Active days: </span>
                <span className="font-mono tabular-nums font-bold text-[var(--ink-primary)]">
                  {stats.activeDays}
                </span>
              </div>
              <div>
                <span className="text-[var(--ink-muted)] font-semibold">Sessions: </span>
                <span className="font-mono tabular-nums font-bold text-[var(--ink-primary)]">
                  {stats.sessionCount}
                </span>
              </div>
              <div>
                <span className="text-[var(--ink-muted)] font-semibold">Drawn marks: </span>
                <span className="font-mono tabular-nums font-bold text-[var(--accent-blue)]">
                  {stats.drawnMarkCount}
                </span>
              </div>
            </div>

            <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
              Click any empty day to draw a study mark
            </span>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="py-2 text-center text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]"
              >
                {day}
              </div>
            ))}
          </div>

          {/* 6x7 Day Grid */}
          <div className="grid grid-cols-7 divide-x divide-y divide-[var(--border-subtle)]">
            {cells.map((cell) => {
              const isSelected = cell.dateKey === selectedDateKey;
              const primaryMark = cell.drawnMarks[0];
              const extraMarkCount = Math.max(0, cell.drawnMarks.length - 1);

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  data-testid={`calendar-day-${cell.dateKey}`}
                  data-current-month={cell.isCurrentMonth ? 'true' : 'false'}
                  onClick={() => handleDayCellClick(cell)}
                  aria-label={`${formatCalendarDayHeading(cell.dateKey)}: ${
                    cell.hasActivity
                      ? `${cell.sessionCount} ${cell.sessionCount === 1 ? 'session' : 'sessions'}${
                          cell.totalMinutes > 0 ? `, ${formatDuration(cell.totalMinutes)}` : ''
                        }`
                      : 'no study sessions yet, click to draw a mark'
                  }`}
                  className={`group relative min-h-[78px] lg:min-h-[86px] p-1.5 sm:p-2 text-left flex flex-col justify-between transition-colors ${
                    !cell.isCurrentMonth
                      ? 'bg-[var(--bg-surface-soft)]/55 opacity-55'
                      : cell.hasActivity
                        ? 'bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)]'
                        : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-soft)]'
                  } ${
                    isSelected
                      ? 'ring-2 ring-inset ring-[var(--accent-blue)] z-10'
                      : ''
                  }`}
                >
                  {/* Day number + duration */}
                  <div className="flex items-center justify-between gap-1 w-full">
                    <span
                      className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-mono tabular-nums font-bold ${
                        cell.isToday
                          ? 'bg-[var(--accent-blue)] text-white'
                          : 'text-[var(--ink-primary)]'
                      }`}
                    >
                      {cell.dayOfMonth}
                    </span>

                    {cell.totalMinutes > 0 ? (
                      <span className="font-mono tabular-nums text-[11px] font-bold text-[var(--ink-secondary)]">
                        {formatDuration(cell.totalMinutes)}
                      </span>
                    ) : !cell.hasActivity && tabResources.length > 0 ? (
                      <PenTool
                        className="w-3 h-3 text-[var(--ink-muted)] opacity-0 group-hover:opacity-75 transition-opacity"
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>

                  {/* Hand-drawn session mark thumbnail */}
                  <div className="flex-1 flex items-center justify-center py-0.5 min-h-[34px]">
                    {primaryMark ? (
                      <div className="relative flex items-center justify-center">
                        <SketchMarkThumb
                          strokes={primaryMark}
                          theme={theme}
                          className="w-14 h-9"
                          label={`Study mark on ${cell.dateKey}`}
                        />
                        {extraMarkCount > 0 && (
                          <span className="absolute -top-1 -right-2 font-mono tabular-nums text-[10px] font-bold text-[var(--accent-blue)]">
                            +{extraMarkCount}
                          </span>
                        )}
                      </div>
                    ) : cell.hasActivity ? (
                      <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent-sage)] border border-[var(--border-ink)]" />
                    ) : null}
                  </div>

                  {/* Topic preview */}
                  <div className="w-full min-h-[15px]">
                    {cell.sessions.length > 0 && (
                      <span className="block text-[10px] font-semibold text-[var(--ink-secondary)] truncate">
                        {cell.sessions[0].resourceName}
                        {cell.sessions.length > 1 ? ` +${cell.sessions.length - 1}` : ''}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right: Selected Day Study Log */}
        <aside
          data-testid="calendar-day-drawer"
          aria-label="Selected day study sessions"
          className="ink-card rounded-xl bg-[var(--bg-surface)] overflow-hidden flex flex-col"
        >
          <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                Study Log
              </div>
              <h2 className="font-display text-2xl leading-tight text-[var(--ink-primary)] mt-0.5">
                {formatCalendarDayHeading(selectedDateKey)}
              </h2>
              <div className="text-xs text-[var(--ink-secondary)] font-mono tabular-nums mt-0.5">
                {selectedSessions.length}{' '}
                {selectedSessions.length === 1 ? 'session' : 'sessions'}
                {selectedDayMinutes > 0 ? ` · ${formatDuration(selectedDayMinutes)}` : ''}
              </div>
            </div>

            {tabResources.length > 0 && (
              <button
                type="button"
                data-testid="calendar-draw-mark-btn"
                onClick={() => setDrawModalDateKey(selectedDateKey)}
                className="ink-btn-primary h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
              >
                <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Draw Mark</span>
              </button>
            )}
          </div>

          <div className="p-4 space-y-3">
            {selectedSessions.length === 0 ? (
              <div className="p-4 rounded-xl bg-[var(--bg-surface-soft)] border border-dashed border-[var(--border-subtle)] text-center space-y-2.5">
                <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                  {tabResources.length > 0
                    ? 'No study marks drawn on this day yet. Sketch a checkmark, star, or quick mark to record your study session.'
                    : 'Add a Skill and Resource on the 3D Map first to start marking study days.'}
                </p>
                {tabResources.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDrawModalDateKey(selectedDateKey)}
                    className="ink-btn h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <PenTool className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
                    <span>Open Draw Pad</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {selectedSessions.map((session) => {
                  const resumeTarget = resolveResumeTarget(session);
                  return (
                    <article
                      key={session.logId}
                      data-testid={`calendar-session-${session.logId}`}
                      className="p-3 rounded-xl bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] space-y-2.5"
                    >
                      <div className="flex items-start gap-3">
                        {/* Mini framed hand-drawn mark */}
                        {session.sketchMark && session.sketchMark.length > 0 && (
                          <div className="shrink-0 w-16 h-12 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-ink)] flex items-center justify-center paper-grid-bg">
                            <SketchMarkThumb
                              strokes={session.sketchMark}
                              theme={theme}
                              className="w-14 h-10"
                              label={`Drawn mark for ${session.resourceName}`}
                            />
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] font-semibold text-[var(--ink-muted)] truncate">
                                {joinTopicPath(session.skillName, session.subjectName)}
                              </div>
                              <h3 className="text-sm font-bold text-[var(--ink-primary)] leading-snug break-words">
                                {session.resourceName}
                              </h3>
                            </div>
                            <span className="shrink-0 font-mono tabular-nums text-xs font-bold text-[var(--accent-blue)]">
                              {session.durationMinutes > 0
                                ? formatDuration(session.durationMinutes)
                                : 'Marked'}
                            </span>
                          </div>

                          {session.note && (
                            <p className="text-xs text-[var(--ink-secondary)] mt-1 leading-relaxed">
                              {session.note}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Actions: Resume Doc / Open on Map / Delete */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                        <div className="flex flex-wrap items-center gap-2">
                          {resumeTarget?.kind === 'pdf' && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenPdfDoc(
                                  resumeTarget.pdf,
                                  resumeTarget.pageNumber,
                                  session.resourceId
                                )
                              }
                              className="ink-link inline-flex items-center gap-1 text-xs font-bold text-[var(--accent-blue)]"
                            >
                              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                              <span className="max-w-[140px] truncate">{resumeTarget.label}</span>
                            </button>
                          )}
                          {resumeTarget?.kind === 'url' && (
                            <a
                              href={resumeTarget.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ink-link inline-flex items-center gap-1 text-xs font-bold text-[var(--accent-blue)]"
                            >
                              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                              <span className="max-w-[140px] truncate">{resumeTarget.label}</span>
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenResourceOnMap(session.nodeId)}
                            className="inline-flex items-center gap-0.5 text-xs font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                          >
                            <span>3D Map</span>
                            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => onRemoveLog(session.resourceId, session.logId)}
                          aria-label={`Remove study session on ${session.resourceName}`}
                          className="p-1 text-[var(--ink-muted)] hover:text-[var(--accent-coral)]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Click-a-day Draw-to-Mark Popup Pad */}
      <DrawSessionModal
        open={drawModalDateKey !== null}
        dateKey={drawModalDateKey ?? selectedDateKey}
        theme={theme}
        resources={tabResources}
        onClose={() => setDrawModalDateKey(null)}
        onSave={handleSaveDrawnSession}
      />
    </div>
  );
};
