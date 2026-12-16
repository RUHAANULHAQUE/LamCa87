import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bookmark,
  BookOpen,
  Eye,
  EyeOff,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  Play,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  PageKeywordMatch,
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  SketchStroke,
  StudyEffort,
  TimeLogSource,
} from '../types/lamca';
import { formatClockHMS, formatDuration, localDateKey } from '../lib/masteryEngine';
import { formatFileSize, MAX_PDF_BYTES } from '../lib/documentSearch';
import { EFFORT_LABELS, nextEffortLevel, resolveLogEffort } from '../lib/studyCalendar';
import type { PdfAttachTarget, PdfUploadProgress } from '../hooks/useDocumentLibrary';
import { FLUSH_EDITS_EVENT } from '../lib/workspaceStorage';
import { NotesVoiceToolbar } from './NotesVoiceToolbar';
import { NotebookSketchpad } from './NotebookSketchpad';

const NOTES_SAVE_DELAY_MS = 400;
const QUICK_ADD_MINUTES = [15, 30, 60];
const RECENT_LOGS = 4;

export interface ResourceTimerState {
  running: boolean;
  elapsedSeconds: number;
}

export interface ResourceMoveOption {
  id: string;
  name: string;
  pathLabel: string;
  tabId: string;
}

interface ResourceCardProps {
  resource: ResourceNodeRecord;
  weekMinutes: number;
  shareOfMapPct: number;
  timer: ResourceTimerState | null;
  hideTimerClock?: boolean;
  onToggleHideTimerClock?: () => void;
  pdfs: ResourcePdfIndexRecord[];
  allResourceOptions?: ResourceMoveOption[];
  pdfUploadProgress: PdfUploadProgress | null;
  pdfError: string | null;
  pdfNotice: string | null;
  learnFirst: React.ReactNode;
  onStartTimer: (resourceId: string) => void;
  onStopTimer: () => void;
  onSetDone: (resourceId: string, done: boolean) => void;
  onUpdateNotes: (resourceId: string, notes: string) => void;
  onUpdateSketches: (resourceId: string, sketches: SketchStroke[]) => void;
  onAddResourceLink: (resourceId: string, title: string, url: string) => boolean;
  onRemoveResourceLink: (resourceId: string, linkId: string) => void;
  onLogResourceTime: (resourceId: string, durationMinutes: number, source: TimeLogSource) => void;
  onUpdateTimeLogEffort: (resourceId: string, logId: string, effort: StudyEffort) => void;
  onRemoveResourceTimeLog: (resourceId: string, logId: string) => void;
  onDismissPdfError: () => void;
  onAttachPdf: (target: PdfAttachTarget, file: File) => Promise<unknown>;
  onDeletePdf: (docId: string) => Promise<unknown>;
  onReassignPdf?: (docId: string, target: { resourceId: string; resourceName: string; tabId: string }) => Promise<unknown>;
  onOpenPdfPage: (
    doc: ResourcePdfIndexRecord,
    pageNumber: number,
    keyword?: string,
    matchedPages?: PageKeywordMatch[],
    resourceId?: string
  ) => void;
}

const EFFORT_CHIP_STYLE: Record<StudyEffort, string> = {
  light: 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]',
  steady: 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]',
  deep: 'bg-[var(--accent-coral-soft)] text-[var(--accent-coral)]',
};

/**
 * Calm, streamlined study card for a single Resource:
 * Done toggle + timer, ruled-paper notes, direct PDFs & links, Learn-first links, and recent time log.
 * No checklists or milestones.
 */
export const ResourceCard: React.FC<ResourceCardProps> = ({
  resource,
  weekMinutes,
  shareOfMapPct,
  timer,
  hideTimerClock = false,
  onToggleHideTimerClock,
  pdfs,
  allResourceOptions = [],
  pdfUploadProgress,
  pdfError,
  pdfNotice,
  learnFirst,
  onStartTimer,
  onStopTimer,
  onSetDone,
  onUpdateNotes,
  onUpdateSketches,
  onAddResourceLink,
  onRemoveResourceLink,
  onLogResourceTime,
  onUpdateTimeLogEffort,
  onRemoveResourceTimeLog,
  onDismissPdfError,
  onAttachPdf,
  onDeletePdf,
  onReassignPdf,
  onOpenPdfPage,
}) => {
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [addingLink, setAddingLink] = useState(false);
  const [newLinkTitle, setNewLinkTitle] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState(resource.referenceNotes);
  const [reassigningDocId, setReassigningDocId] = useState<string | null>(null);
  const [reassignTargetId, setReassignTargetId] = useState<string>('');

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const pdfUploading = Boolean(pdfUploadProgress);
  const done = resource.status === 'completed';

  const otherResources = useMemo(
    () => allResourceOptions.filter((r) => r.id !== resource.id),
    [allResourceOptions, resource.id]
  );

  useEffect(() => {
    if (!reassigningDocId) return;
    if (otherResources.length === 0) {
      setReassigningDocId(null);
      setReassignTargetId('');
    } else if (!otherResources.some((o) => o.id === reassignTargetId)) {
      setReassignTargetId(otherResources[0].id);
    }
  }, [reassigningDocId, reassignTargetId, otherResources]);

  const pendingNotesRef = useRef<{ resourceId: string; text: string } | null>(null);
  const notesTimerRef = useRef<number | null>(null);

  const flushNotes = useCallback(() => {
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = null;
    }
    const pending = pendingNotesRef.current;
    pendingNotesRef.current = null;
    if (pending) onUpdateNotes(pending.resourceId, pending.text);
  }, [onUpdateNotes]);

  const queueNotes = useCallback(
    (resourceId: string, text: string) => {
      pendingNotesRef.current = { resourceId, text };
      if (notesTimerRef.current !== null) window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = window.setTimeout(flushNotes, NOTES_SAVE_DELAY_MS);
    },
    [flushNotes]
  );

  useEffect(() => flushNotes, [flushNotes]);
  useEffect(() => {
    window.addEventListener(FLUSH_EDITS_EVENT, flushNotes);
    return () => window.removeEventListener(FLUSH_EDITS_EVENT, flushNotes);
  }, [flushNotes]);

  useEffect(() => {
    if (!pendingNotesRef.current) setNotesDraft(resource.referenceNotes);
  }, [resource.referenceNotes]);

  const handleAddLinkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ok = onAddResourceLink(resource.id, newLinkTitle, newLinkUrl);
    if (!ok) {
      setLinkError('Enter a full web address, like https://example.com');
      return;
    }
    setLinkError(null);
    setNewLinkTitle('');
    setNewLinkUrl('');
    setAddingLink(false);
  };

  const handlePdfInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onAttachPdf({ resourceId: resource.id, resourceName: resource.name }, file);
  };

  const logsNewestFirst = [...resource.timeLogs].sort(
    (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
  );
  const shownLogs = showAllLogs ? logsNewestFirst : logsNewestFirst.slice(0, RECENT_LOGS);

  return (
    <div data-testid="resource-card" className="space-y-5">
      {/* Done & Study Timer */}
      <section className="p-3.5 rounded-xl bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              data-testid="resource-done-checkbox"
              checked={done}
              onChange={(e) => onSetDone(resource.id, e.target.checked)}
              className="w-4 h-4 accent-[var(--accent-sage)] cursor-pointer"
            />
            <span
              className={`text-sm font-bold ${
                done ? 'text-[var(--accent-sage)]' : 'text-[var(--ink-primary)]'
              }`}
            >
              Done
            </span>
          </label>
          <span
            data-testid="resource-status-text"
            className="text-xs font-semibold text-[var(--ink-secondary)]"
          >
            {done
              ? 'Completed'
              : timer
                ? 'Studying now'
                : resource.status === 'in_progress'
                  ? 'In progress'
                  : 'Ready to start'}
          </span>
        </div>

        {timer ? (
          <div className="flex items-center gap-3">
            <button
              type="button"
              data-testid="resource-stop-btn"
              onClick={onStopTimer}
              title="Stop the timer and save the time"
              className="ink-btn inline-flex items-center justify-center gap-1.5 h-9 px-4 text-xs font-bold bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] rounded-lg"
            >
              <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              <span>Stop & Save</span>
            </button>
            <span
              data-testid="resource-timer-clock"
              className="font-mono tabular-nums text-base font-bold text-[var(--ink-primary)]"
            >
              {hideTimerClock ? '••:••' : formatClockHMS(timer.elapsedSeconds)}
            </span>
            {onToggleHideTimerClock && (
              <button
                type="button"
                onClick={onToggleHideTimerClock}
                aria-label={hideTimerClock ? 'Show ticking timer numbers' : 'Hide ticking timer numbers'}
                title={hideTimerClock ? 'Show clock' : 'Hide clock'}
                className="p-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] rounded"
              >
                {hideTimerClock ? (
                  <Eye className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-testid="resource-start-btn"
              onClick={() => onStartTimer(resource.id)}
              title="Start a timer that counts up"
              className="ink-btn-primary inline-flex items-center justify-center gap-1.5 h-9 px-4 text-xs font-bold rounded-lg"
            >
              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              <span>Start studying</span>
            </button>
            <span
              data-testid="resource-time-summary"
              className="text-xs font-mono tabular-nums font-semibold text-[var(--ink-secondary)]"
            >
              {formatDuration(resource.timeSpentMinutes)} total
              {weekMinutes > 0 ? ` · ${formatDuration(weekMinutes)} this week` : ''}
            </span>
          </div>
        )}
      </section>

      {/* Study Docs: PDFs & Web Links (Un-buried, directly accessible) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-lg leading-none text-[var(--ink-primary)]">
            Study docs & links
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="resource-attach-pdf-btn"
              disabled={pdfUploading}
              onClick={() => pdfInputRef.current?.click()}
              className="ink-link inline-flex items-center gap-1 text-xs font-bold text-[var(--accent-blue)] disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{pdfUploading ? 'Reading…' : '+ PDF'}</span>
            </button>
            <button
              type="button"
              onClick={() => setAddingLink((v) => !v)}
              className="ink-link inline-flex items-center gap-1 text-xs font-bold text-[var(--accent-blue)]"
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>+ Link</span>
            </button>
            <input
              ref={pdfInputRef}
              data-testid="resource-pdf-input"
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={handlePdfInputChange}
            />
          </div>
        </div>

        {/* PDF Feedback */}
        {(pdfUploadProgress || pdfError || pdfNotice) && (
          <div className="space-y-1">
            {pdfUploadProgress && (
              <div role="status" className="flex items-center gap-2 text-xs font-semibold text-[var(--accent-blue)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                <span className="truncate">
                  Reading {pdfUploadProgress.fileName}
                  {pdfUploadProgress.totalPages > 0
                    ? `, page ${pdfUploadProgress.currentPage}/${pdfUploadProgress.totalPages}`
                    : '…'}
                </span>
              </div>
            )}
            {pdfError && (
              <div role="alert" className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--accent-coral)]">
                <span>{pdfError}</span>
                <button type="button" onClick={onDismissPdfError} aria-label="Dismiss">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {!pdfError && pdfNotice && (
              <div role="status" className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--accent-sage)]">
                <span>{pdfNotice}</span>
                <button type="button" onClick={onDismissPdfError} aria-label="Dismiss">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Inline Add Web Link Form */}
        {addingLink && (
          <form
            onSubmit={handleAddLinkSubmit}
            className="p-2.5 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-ink)] space-y-2"
          >
            <input
              data-testid="resource-link-title-input"
              type="text"
              autoFocus
              value={newLinkTitle}
              onChange={(e) => setNewLinkTitle(e.target.value)}
              placeholder="Title (e.g. Lecture 3 notes)"
              aria-label="Link title"
              className="w-full h-8 px-2.5 text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--border-ink)] rounded text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            <input
              data-testid="resource-link-url-input"
              type="text"
              value={newLinkUrl}
              onChange={(e) => setNewLinkUrl(e.target.value)}
              placeholder="https://..."
              aria-label="Link address"
              className="w-full h-8 px-2.5 text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--border-ink)] rounded text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            {linkError && <p className="text-xs font-semibold text-[var(--accent-coral)]">{linkError}</p>}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setAddingLink(false);
                  setLinkError(null);
                }}
                className="h-7 px-2 text-xs font-semibold text-[var(--ink-secondary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="resource-link-add-btn"
                className="ink-btn-primary h-7 px-3 text-xs font-bold rounded"
              >
                Save link
              </button>
            </div>
          </form>
        )}

        {/* PDFs + Web Links Combined List */}
        {pdfs.length === 0 && resource.links.length === 0 ? (
          <p className="text-xs text-[var(--ink-muted)] leading-relaxed">
            Attach a PDF (up to {formatFileSize(MAX_PDF_BYTES)}) or save a web link so you can jump right back in from here or your Calendar.
          </p>
        ) : (
          <div className="space-y-1.5">
            {pdfs.map((doc) => {
              const resumePage = doc.lastPageNumber && doc.lastPageNumber > 1 ? doc.lastPageNumber : 1;
              const isReassigning = reassigningDocId === doc.id;
              return (
                <div
                  key={doc.id}
                  className="rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() => onOpenPdfPage(doc, resumePage, undefined, [], resource.id)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left group"
                    >
                      <FileText className="w-4 h-4 text-[var(--accent-coral)] shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--ink-primary)] group-hover:text-[var(--accent-blue)] truncate">
                          {doc.fileName}
                        </div>
                        <div className="text-xs font-mono text-[var(--ink-secondary)] flex items-center gap-1.5">
                          <BookOpen className="w-3 h-3 text-[var(--accent-blue)]" aria-hidden="true" />
                          <span>
                            {resumePage > 1 ? `Continue p.${resumePage}` : 'Open book'} · {doc.pageCount}p
                          </span>
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {onReassignPdf && otherResources.length > 0 && (
                        <button
                          type="button"
                          data-testid={`reassign-pdf-btn-${doc.id}`}
                          onClick={() => {
                            if (isReassigning) {
                              setReassigningDocId(null);
                            } else {
                              setReassigningDocId(doc.id);
                              setReassignTargetId(otherResources[0]?.id ?? '');
                            }
                          }}
                          title="Move PDF to another Resource note"
                          aria-label={`Move ${doc.fileName} to another Resource`}
                          className="p-1 text-[var(--ink-muted)] hover:text-[var(--accent-blue)]"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeletePdf(doc.id)}
                        aria-label={`Delete ${doc.fileName}`}
                        className="p-1 text-[var(--ink-muted)] hover:text-[var(--accent-coral)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {isReassigning && onReassignPdf && (
                    <div className="px-2.5 pb-2.5 pt-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-1.5">
                      <label className="block text-xs font-bold text-[var(--ink-secondary)]">
                        Move PDF to another Resource:
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          data-testid="reassign-pdf-select"
                          value={reassignTargetId}
                          onChange={(e) => setReassignTargetId(e.target.value)}
                          className="flex-1 min-w-0 h-8 px-2 text-xs bg-[var(--bg-surface-soft)] border border-[var(--border-ink)] rounded text-[var(--ink-primary)]"
                        >
                          {otherResources.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.pathLabel}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          data-testid="reassign-pdf-confirm-btn"
                          onClick={() => {
                            const target =
                              otherResources.find((o) => o.id === reassignTargetId) ??
                              otherResources[0];
                            if (!target) return;
                            void onReassignPdf(doc.id, {
                              resourceId: target.id,
                              resourceName: target.name,
                              tabId: target.tabId,
                            });
                            setReassigningDocId(null);
                          }}
                          className="ink-btn-primary h-8 px-2.5 text-xs font-bold rounded shrink-0"
                        >
                          Move
                        </button>
                        <button
                          type="button"
                          onClick={() => setReassigningDocId(null)}
                          className="h-8 px-2 text-xs font-semibold text-[var(--ink-muted)]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {resource.links.map((lnk) => (
              <div
                key={lnk.id}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)]"
              >
                <a
                  href={lnk.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 min-w-0 flex-1 text-xs font-bold text-[var(--accent-blue)] hover:underline"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
                  <span className="truncate">{lnk.title}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => onRemoveResourceLink(resource.id, lnk.id)}
                  aria-label="Remove external link"
                  className="p-1 text-[var(--ink-muted)] hover:text-[var(--accent-coral)] shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Ruled Notebook Notes + Voice (STT/TTS) + Expandable Sketchpad */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="resource-notes-area"
            className="block font-display text-lg leading-none text-[var(--ink-primary)]"
          >
            Notebook notes
          </label>
          <NotesVoiceToolbar
            notesText={notesDraft}
            contextKey={resource.id}
            compact
            onAppendTranscript={(transcript) => {
              setNotesDraft((prev) => {
                const next = prev.trim() ? `${prev.trimEnd()} ${transcript}` : transcript;
                queueNotes(resource.id, next);
                return next;
              });
            }}
          />
        </div>
        <textarea
          id="resource-notes-area"
          data-testid="resource-notes-textarea"
          rows={5}
          value={notesDraft}
          onChange={(e) => {
            setNotesDraft(e.target.value);
            queueNotes(resource.id, e.target.value);
          }}
          onBlur={flushNotes}
          placeholder="Key ideas, tricky questions, and takeaways saved from PDFs…"
          className="w-full px-3 py-2 text-sm notebook-ruled border-[1.5px] border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-blue)] resize-y"
        />
        <NotebookSketchpad
          strokes={resource.referenceSketches ?? []}
          onChange={(nextStrokes) => onUpdateSketches(resource.id, nextStrokes)}
          heightPx={190}
        />
      </section>

      {/* Learn First */}
      {learnFirst}

      {/* Recent Study Log + Quick Add Time */}
      <section className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-lg leading-none text-[var(--ink-primary)]">
            Study log
          </h3>
          <div
            className="flex items-center gap-1"
            role="group"
            aria-label="Quick log study time"
          >
            {QUICK_ADD_MINUTES.map((mins) => (
              <button
                key={mins}
                type="button"
                data-testid={`resource-add-${mins}m-btn`}
                onClick={() => onLogResourceTime(resource.id, mins, 'manual')}
                title={`Log ${formatDuration(mins)} studied`}
                className="h-7 px-2 text-[11px] font-mono font-bold bg-[var(--bg-surface-soft)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-ink)] text-[var(--ink-primary)] rounded-md"
              >
                +{formatDuration(mins)}
              </button>
            ))}
          </div>
        </div>

        <p className="text-xs text-[var(--ink-muted)]">
          {formatDuration(resource.timeSpentMinutes)} total · {shareOfMapPct}% of this map
        </p>

        {shownLogs.length > 0 && (
          <div className="space-y-1.5">
            {shownLogs.map((log) => {
              const effort = resolveLogEffort(log);
              return (
                <div
                  key={log.id}
                  className="flex items-start justify-between gap-2 p-2 rounded-lg bg-[var(--bg-surface-soft)]/70 border border-[var(--border-subtle)] text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-[var(--ink-primary)]">
                        {formatDuration(log.durationMinutes)}
                      </span>
                      <span className="text-[var(--ink-muted)]">
                        ·{' '}
                        {(() => {
                          const d = new Date(log.timestamp);
                          return Number.isNaN(d.getTime()) ? log.timestamp.slice(0, 10) : localDateKey(d);
                        })()}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateTimeLogEffort(resource.id, log.id, nextEffortLevel(effort))
                        }
                        title="Tap to change effort tag"
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold border border-[var(--border-ink)]/40 cursor-pointer ${EFFORT_CHIP_STYLE[effort]}`}
                      >
                        {EFFORT_LABELS[effort]}
                      </button>
                    </div>
                    {log.note && (
                      <div className="text-[11px] text-[var(--ink-secondary)] leading-snug">
                        {log.note}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveResourceTimeLog(resource.id, log.id)}
                    aria-label="Delete time entry"
                    className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--accent-coral)] shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
            {resource.timeLogs.length > RECENT_LOGS && (
              <button
                type="button"
                onClick={() => setShowAllLogs((v) => !v)}
                className="ink-link text-xs font-bold text-[var(--accent-blue)]"
              >
                {showAllLogs ? 'Show fewer' : `Show all ${resource.timeLogs.length} sessions`}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
