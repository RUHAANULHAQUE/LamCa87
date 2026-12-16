import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  SkipForward,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type {
  RecallSelfCheckRating,
  ResourcePdfIndexRecord,
  SketchStroke,
} from '../types/lamca';
import type { RecallQueueItem } from '../lib/recallEngine';
import type { OpenedPdfHandle } from '../lib/pdfProcessor';
import { NotesVoiceToolbar } from './NotesVoiceToolbar';
import { NotebookSketchpad } from './NotebookSketchpad';

interface RecallQueueModalProps {
  open: boolean;
  dueItems: RecallQueueItem[];
  earlyPracticeItems: RecallQueueItem[];
  loadBinary: (docId: string) => Promise<ArrayBuffer | null>;
  onCompleteTopic: (payload: {
    resourceId: string;
    rating: RecallSelfCheckRating;
    recallNotes: string;
    recallSketch?: SketchStroke[];
    appendToNotebookNotes: boolean;
    isEarlyPractice?: boolean;
  }) => void;
  onClose: () => void;
}

interface CompletedSummaryEntry {
  resourceId: string;
  resourceName: string;
  rating: RecallSelfCheckRating;
}

/** Embedded live PDF viewer for the right-side self-check column */
const InlineRecallPdfPane: React.FC<{
  doc: ResourcePdfIndexRecord;
  loadBinary: (docId: string) => Promise<ArrayBuffer | null>;
}> = ({ doc, loadBinary }) => {
  const [pdfHandle, setPdfHandle] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(doc.lastPageNumber || 1);
  const [scale, setScale] = useState(0.95);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setPageNumber(Math.max(1, Math.min(doc.pageCount || 1, doc.lastPageNumber || 1)));
  }, [doc.id, doc.pageCount, doc.lastPageNumber]);

  useEffect(() => {
    let cancelled = false;
    let openedRef: OpenedPdfHandle | null = null;
    setLoading(true);
    setError(null);
    setPdfHandle(null);

    loadBinary(doc.id)
      .then(async (buffer) => {
        if (cancelled) return;
        if (!buffer) {
          setError('PDF binary could not be loaded from local storage.');
          return;
        }
        const { openPdfDocumentHandle } = await import('../lib/pdfProcessor');
        const opened = await openPdfDocumentHandle(buffer);
        if (cancelled) {
          await opened.destroy();
          return;
        }
        openedRef = opened;
        setPdfHandle(opened.pdf);
        setPageNumber((p) => Math.max(1, Math.min(opened.pdf.numPages, p)));
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to render PDF.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (openedRef) {
        openedRef.destroy().catch(() => undefined);
      }
    };
  }, [doc.id, loadBinary]);

  useEffect(() => {
    if (!pdfHandle || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    const safePage = Math.max(1, Math.min(pageNumber, pdfHandle.numPages));

    pdfHandle
      .getPage(safePage)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
        renderTask = page.render({ canvasContext: ctx, canvas, viewport, transform });
        return renderTask.promise;
      })
      .catch((err) => {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          setError(err instanceof Error ? err.message : 'Failed to render page.');
        }
      });

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore cancellation race
        }
      }
    };
  }, [pdfHandle, pageNumber, scale]);

  const totalPages = pdfHandle?.numPages ?? doc.pageCount;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--bg-surface-soft)] border-b border-[var(--border-subtle)]">
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            aria-label="Previous PDF page"
            className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] disabled:opacity-35"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="px-2 text-xs font-bold tabular-nums text-[var(--ink-primary)]">
            Page {pageNumber} / {totalPages}
          </span>
          <button
            type="button"
            disabled={pageNumber >= totalPages}
            onClick={() => setPageNumber((p) => Math.min(totalPages, p + 1))}
            aria-label="Next PDF page"
            className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] disabled:opacity-35"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.55, Number((s - 0.15).toFixed(2))))}
            aria-label="Zoom out"
            className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-10 text-center text-xs font-bold tabular-nums text-[var(--ink-secondary)]">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.0, Number((s + 0.15).toFixed(2))))}
            aria-label="Zoom in"
            className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto notebook-paper p-4 flex items-start justify-center">
        {error ? (
          <div className="my-auto text-center text-sm font-semibold text-[var(--accent-coral)] px-4">
            {error}
          </div>
        ) : loading ? (
          <div className="my-auto flex items-center gap-2 text-sm text-[var(--ink-secondary)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-blue)]" aria-hidden="true" />
            <span>Loading real PDF…</span>
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            data-testid="recall-pdf-canvas"
            className="block rounded-lg border-[1.5px] border-[var(--border-ink)] bg-white shadow-[var(--shadow-ink)]"
          />
        )}
      </div>
    </div>
  );
};

export const RecallQueueModal: React.FC<RecallQueueModalProps> = ({
  open,
  dueItems,
  earlyPracticeItems,
  loadBinary,
  onCompleteTopic,
  onClose,
}) => {
  // Snapshot the queue when the modal opens so completing a topic advances cleanly by index
  const [queue, setQueue] = useState<RecallQueueItem[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [phase, setPhase] = useState<'recall' | 'compare' | 'done'>('recall');
  const [recallNotes, setRecallNotes] = useState('');
  const [recallSketch, setRecallSketch] = useState<SketchStroke[]>([]);
  const [rating, setRating] = useState<RecallSelfCheckRating>('solid');
  const [appendToNotes, setAppendToNotes] = useState(false);
  const [activeSourceTab, setActiveSourceTab] = useState<string>('notes');
  const [completed, setCompleted] = useState<CompletedSummaryEntry[]>([]);
  const [isEarlyPracticeSession, setIsEarlyPracticeSession] = useState(false);

  const wasOpenRef = useRef(false);

  const initSession = useCallback((items: RecallQueueItem[], earlyPractice = false) => {
    setQueue(items);
    setCurrentIdx(0);
    setPhase('recall');
    setRecallNotes('');
    setRecallSketch([]);
    setRating('solid');
    setAppendToNotes(false);
    setCompleted([]);
    setIsEarlyPracticeSession(earlyPractice);
    const first = items[0];
    setActiveSourceTab(first && first.pdfs.length > 0 ? first.pdfs[0].id : 'notes');
  }, []);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      initSession(dueItems, false);
    }
    wasOpenRef.current = open;
  }, [open, dueItems, initSession]);

  // Escape closes the recall modal
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const currentItem = queue[currentIdx] ?? null;

  const moveToIndex = (nextIdx: number) => {
    if (nextIdx >= queue.length) {
      setPhase('done');
      return;
    }
    const nextItem = queue[nextIdx];
    setCurrentIdx(nextIdx);
    setPhase('recall');
    setRecallNotes('');
    setRecallSketch([]);
    setRating('solid');
    setAppendToNotes(false);
    setActiveSourceTab(nextItem.pdfs.length > 0 ? nextItem.pdfs[0].id : 'notes');
  };

  const handleFinishRecallStep = () => {
    if (!currentItem) return;
    setActiveSourceTab(currentItem.pdfs.length > 0 ? currentItem.pdfs[0].id : 'notes');
    setPhase('compare');
  };

  const handleConfirmAndNext = () => {
    if (!currentItem) return;
    onCompleteTopic({
      resourceId: currentItem.resource.id,
      rating,
      recallNotes,
      recallSketch: recallSketch.length > 0 ? recallSketch : undefined,
      appendToNotebookNotes: appendToNotes && recallNotes.trim().length > 0,
      isEarlyPractice: isEarlyPracticeSession || !currentItem.isOverdue24h,
    });
    setCompleted((prev) => [
      ...prev,
      {
        resourceId: currentItem.resource.id,
        resourceName: currentItem.resource.name,
        rating,
      },
    ]);
    moveToIndex(currentIdx + 1);
  };

  const handleAppendTranscript = (transcript: string) => {
    setRecallNotes((prev) => {
      const base = prev.trimEnd();
      return base ? `${base}\n${transcript}` : transcript;
    });
  };

  const selectedPdf =
    currentItem?.pdfs.find((d) => d.id === activeSourceTab) ?? null;

  return (
    <div
      data-testid="recall-queue-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="24-Hour Active Recall Session"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl h-[90vh] ink-card rounded-xl flex flex-col overflow-hidden bg-[var(--bg-canvas)]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[var(--accent-blue-soft)] border border-[var(--border-ink)] flex items-center justify-center shrink-0">
              <Brain className="w-5 h-5 text-[var(--accent-blue)]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-[var(--ink-muted)] flex items-center gap-2">
                <span>24-Hour Active Recall</span>
                {currentItem && phase !== 'done' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span data-testid="recall-progress-indicator" className="text-[var(--accent-blue)]">
                      Topic {currentIdx + 1} of {queue.length}
                    </span>
                  </>
                )}
              </div>
              <h2 className="text-lg font-bold text-[var(--ink-primary)] truncate leading-tight">
                {phase === 'done'
                  ? 'Recall Session Complete'
                  : currentItem
                    ? currentItem.resource.name
                    : 'All Caught Up!'}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {currentItem && phase !== 'done' && queue.length > 1 && (
              <button
                type="button"
                data-testid="recall-skip-btn"
                onClick={() => moveToIndex(currentIdx + 1)}
                className="ink-btn h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1"
              >
                <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Skip Topic</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close 24-hour recall"
              className="ink-btn p-1.5 rounded-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Queue Empty State (no topics 24h overdue) */}
        {queue.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center notebook-paper space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-[var(--accent-sage-soft)] border-2 border-[var(--border-ink)] flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7 text-[var(--accent-sage)]" aria-hidden="true" />
            </div>
            <div className="max-w-md space-y-1.5">
              <h3 className="text-xl font-bold text-[var(--ink-primary)]">
                No topics overdue for 24-hour recall
              </h3>
              <p className="text-sm text-[var(--ink-secondary)] leading-relaxed">
                Once 24 hours have passed after studying a topic, it automatically appears here so
                you can recall it from memory and self-check against your real PDFs and notes.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              {earlyPracticeItems.length > 0 && (
                <button
                  type="button"
                  data-testid="recall-practice-early-btn"
                  onClick={() => initSession(earlyPracticeItems, true)}
                  className="ink-btn-primary h-10 px-4 rounded-lg text-sm font-bold inline-flex items-center gap-2"
                >
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  <span>Practice {earlyPracticeItems.length} Recent Topics Early</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="ink-btn h-10 px-4 rounded-lg text-sm font-bold"
              >
                Back to Map
              </button>
            </div>
          </div>
        ) : phase === 'done' ? (
          /* Session Completion Summary */
          <div
            data-testid="recall-session-complete"
            className="flex-1 flex flex-col items-center justify-center p-8 text-center notebook-paper space-y-5 overflow-y-auto"
          >
            <div className="w-14 h-14 rounded-2xl bg-[var(--accent-sage-soft)] border-2 border-[var(--border-ink)] flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8 text-[var(--accent-sage)]" aria-hidden="true" />
            </div>
            <div className="max-w-lg space-y-1.5">
              <h3 className="text-2xl font-bold text-[var(--ink-primary)]">
                {completed.length > 0 ? 'Great recall session!' : 'Session ended — no topics recalled'}
              </h3>
              <p className="text-sm text-[var(--ink-secondary)]">
                {completed.length > 0
                  ? `You recalled and self-checked ${completed.length} ${
                      completed.length === 1 ? 'topic' : 'topics'
                    } against your original study sources.`
                  : 'All topics in this queue were skipped. They remain ready whenever you want to recall them.'}
              </p>
            </div>

            {completed.length > 0 && (
              <div className="w-full max-w-md ink-card rounded-xl p-4 space-y-2 text-left">
                {completed.map((entry) => (
                  <div
                    key={entry.resourceId}
                    className="flex items-center justify-between gap-2 py-1.5 border-b last:border-b-0 border-[var(--border-subtle)]"
                  >
                    <span className="text-sm font-bold text-[var(--ink-primary)] truncate">
                      {entry.resourceName}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-xs font-bold border border-[var(--border-ink)] ${
                        entry.rating === 'solid'
                          ? 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]'
                          : entry.rating === 'partial'
                            ? 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]'
                            : 'bg-[var(--accent-coral-soft)] text-[var(--accent-coral)]'
                      }`}
                    >
                      {entry.rating === 'solid'
                        ? 'Solid'
                        : entry.rating === 'partial'
                          ? 'Partial'
                          : 'Needs Review'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="ink-btn-primary h-10 px-6 rounded-lg text-sm font-bold"
            >
              Return to Study Map
            </button>
          </div>
        ) : currentItem && phase === 'recall' ? (
          /* STEP 1: Unaided Recall from Memory (PDFs & saved notes hidden) */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Topic context & hidden-sources notice */}
            <div className="px-5 py-2.5 bg-[var(--bg-surface-soft)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[var(--ink-secondary)] font-semibold">
                <span>
                  {currentItem.skillName}
                  {currentItem.subjectName ? ` · ${currentItem.subjectName}` : ''}
                </span>
                {currentItem.isOverdue24h && (
                  <span className="px-2 py-0.5 rounded bg-[var(--accent-amber-soft)] border border-[var(--border-ink)] text-[var(--ink-primary)] font-bold">
                    Studied {currentItem.hoursSinceStudied}h ago
                  </span>
                )}
              </div>
              <div className="inline-flex items-center gap-1.5 text-[var(--ink-muted)] font-semibold">
                <EyeOff className="w-3.5 h-3.5 text-[var(--accent-amber)]" aria-hidden="true" />
                <span>
                  {currentItem.pdfs.length > 0
                    ? `${currentItem.pdfs.length} attached ${currentItem.pdfs.length === 1 ? 'PDF' : 'PDFs'} & saved notes hidden until you finish`
                    : 'Saved notes hidden until you finish'}
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto notebook-paper p-5">
              <div className="max-w-3xl mx-auto ink-card rounded-xl p-5 space-y-4">
                <div className="space-y-1">
                  <div className="text-xs font-bold uppercase tracking-wide text-[var(--accent-blue)]">
                    Step 1 of 2 · Unaided Recall
                  </div>
                  <h3 className="text-xl font-bold text-[var(--ink-primary)]">
                    What do you remember about “{currentItem.resource.name}”?
                  </h3>
                  <p className="text-sm text-[var(--ink-secondary)]">
                    Write down key ideas, definitions, steps, or sketch diagrams from memory before checking your real PDFs and notes side-by-side.
                  </p>
                </div>

                <NotesVoiceToolbar
                  notesText={recallNotes}
                  contextKey={`recall-${currentItem.resource.id}`}
                  onAppendTranscript={handleAppendTranscript}
                />

                <textarea
                  data-testid="recall-notes-textarea"
                  value={recallNotes}
                  onChange={(e) => setRecallNotes(e.target.value)}
                  rows={9}
                  autoFocus
                  placeholder="Write everything you can recall from memory without peeking…"
                  className="w-full px-3.5 py-3 text-base leading-relaxed bg-[var(--bg-canvas)] border-[1.5px] border-[var(--border-ink)] rounded-xl text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-blue)]/40 resize-y min-h-[200px]"
                />

                <NotebookSketchpad
                  strokes={recallSketch}
                  onChange={setRecallSketch}
                  heightPx={190}
                  label="Sketch from Memory"
                />
              </div>
            </div>

            <div className="px-5 py-3 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[var(--ink-muted)]">
                Next: Side-by-side self-check with{' '}
                {currentItem.pdfs.length > 0
                  ? `${currentItem.pdfs.length} real ${currentItem.pdfs.length === 1 ? 'PDF' : 'PDFs'} & notes`
                  : 'your saved notes'}
              </div>
              <button
                type="button"
                data-testid="recall-finish-notes-btn"
                onClick={handleFinishRecallStep}
                className="ink-btn-primary h-10 px-5 rounded-lg text-sm font-bold inline-flex items-center gap-2"
              >
                <Eye className="w-4 h-4" aria-hidden="true" />
                <span>Finish Notes & Check Real Sources</span>
              </button>
            </div>
          </div>
        ) : currentItem ? (
          /* STEP 2: Side-by-Side Self-Check (Your Recall Notes on Left | Real PDF(s) & Saved Notes on Right) */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="px-5 py-2 bg-[var(--accent-sage-soft)] border-b border-[var(--border-ink)] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[var(--ink-primary)]">
                Step 2 of 2 · Side-by-Side Self-Check — compare your recalled notes on the left with your real PDF & saved notes on the right
              </span>
              <span className="font-bold text-[var(--ink-secondary)]">
                {currentItem.pdfs.length} {currentItem.pdfs.length === 1 ? 'PDF' : 'PDFs'} attached
              </span>
            </div>

            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-ink)] overflow-hidden">
              {/* Left Side: Student's Recalled Notes */}
              <div
                data-testid="recall-compare-left"
                className="flex flex-col min-h-0 bg-[var(--bg-surface)] overflow-hidden"
              >
                <div className="px-4 py-2.5 bg-[var(--bg-surface-soft)] border-b border-[var(--border-subtle)] flex items-center justify-between">
                  <span className="text-sm font-bold text-[var(--ink-primary)]">
                    Your Recall Notes
                  </span>
                  <button
                    type="button"
                    onClick={() => setPhase('recall')}
                    className="text-xs font-bold text-[var(--accent-blue)] hover:underline"
                  >
                    Edit recall notes
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {recallNotes.trim() ? (
                    <div className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-ink)] text-base leading-relaxed whitespace-pre-wrap text-[var(--ink-primary)]">
                      {recallNotes}
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-[var(--bg-surface-soft)] border border-dashed border-[var(--border-subtle)] text-sm text-[var(--ink-muted)] italic">
                      No written recall notes entered for this topic.
                    </div>
                  )}

                  {recallSketch.length > 0 && (
                    <NotebookSketchpad
                      strokes={recallSketch}
                      onChange={setRecallSketch}
                      defaultExpanded
                      heightPx={180}
                      label="Your Recalled Sketch"
                    />
                  )}

                  {recallNotes.trim().length > 0 && (
                    <label className="flex items-center gap-2 pt-2 text-sm font-semibold text-[var(--ink-primary)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={appendToNotes}
                        onChange={(e) => setAppendToNotes(e.target.checked)}
                        className="w-4 h-4 accent-[var(--accent-blue)]"
                      />
                      <span>Append my recall notes into Notebook Notes</span>
                    </label>
                  )}
                </div>
              </div>

              {/* Right Side: Real PDF(s) & Saved Reference Notes */}
              <div
                data-testid="recall-compare-right"
                className="flex flex-col min-h-0 bg-[var(--bg-canvas)] overflow-hidden"
              >
                {/* Document Switcher Tabs (works for multiple PDFs on the topic + Saved Notes) */}
                <div className="px-3 py-2 bg-[var(--bg-surface-soft)] border-b border-[var(--border-subtle)] flex items-center gap-1.5 overflow-x-auto">
                  {currentItem.pdfs.map((pdf, idx) => {
                    const active = activeSourceTab === pdf.id;
                    return (
                      <button
                        key={pdf.id}
                        type="button"
                        data-testid={`recall-source-pdf-tab-${idx}`}
                        onClick={() => setActiveSourceTab(pdf.id)}
                        className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-bold border shrink-0 transition-colors ${
                          active
                            ? 'bg-[var(--accent-blue)] text-white dark:text-[#11151C] border-[var(--border-ink)]'
                            : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                        }`}
                      >
                        <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                        <span className="max-w-[160px] truncate">{pdf.fileName}</span>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    data-testid="recall-source-notes-tab"
                    onClick={() => setActiveSourceTab('notes')}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-bold border shrink-0 transition-colors ${
                      activeSourceTab === 'notes'
                        ? 'bg-[var(--accent-amber)] text-white dark:text-[#11151C] border-[var(--border-ink)]'
                        : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Saved Notes & Links</span>
                  </button>
                </div>

                {/* Source Content */}
                <div className="flex-1 min-h-0 overflow-hidden">
                  {selectedPdf ? (
                    <InlineRecallPdfPane
                      key={selectedPdf.id}
                      doc={selectedPdf}
                      loadBinary={loadBinary}
                    />
                  ) : (
                    <div className="h-full overflow-y-auto p-4 space-y-4 notebook-paper">
                      <div className="ink-card rounded-xl p-4 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
                          Original Notebook Notes
                        </div>
                        {currentItem.resource.referenceNotes?.trim() ? (
                          <div className="text-base leading-relaxed whitespace-pre-wrap text-[var(--ink-primary)]">
                            {currentItem.resource.referenceNotes}
                          </div>
                        ) : (
                          <p className="text-sm text-[var(--ink-muted)] italic">
                            No saved notebook notes on this topic yet.
                          </p>
                        )}
                      </div>

                      {currentItem.resource.referenceSketches &&
                        currentItem.resource.referenceSketches.length > 0 && (
                          <NotebookSketchpad
                            strokes={currentItem.resource.referenceSketches}
                            onChange={() => {}}
                            readOnly
                            defaultExpanded
                            heightPx={190}
                            label="Original Reference Sketch"
                          />
                        )}

                      {currentItem.resource.links.length > 0 && (
                        <div className="ink-card rounded-xl p-4 space-y-2">
                          <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
                            Reference Links
                          </div>
                          <div className="space-y-1.5">
                            {currentItem.resource.links.map((link) => (
                              <a
                                key={link.id}
                                href={link.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-2 text-sm font-bold text-[var(--accent-blue)] hover:underline"
                              >
                                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span className="truncate">{link.title || link.url}</span>
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Self-Check Rating & Next Topic Bar */}
            <div className="px-5 py-3 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[var(--ink-secondary)]">How well did you recall it?</span>
                {(
                  [
                    { id: 'solid', label: 'Solid', activeClass: 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] border-[var(--border-ink)]' },
                    { id: 'partial', label: 'Partial', activeClass: 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber)] border-[var(--border-ink)]' },
                    { id: 'needs_review', label: 'Needs Review', activeClass: 'bg-[var(--accent-coral-soft)] text-[var(--accent-coral)] border-[var(--border-ink)]' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`recall-rating-${opt.id}`}
                    onClick={() => setRating(opt.id)}
                    className={`h-8 px-3 rounded-md text-xs font-bold border transition-colors ${
                      rating === opt.id
                        ? opt.activeClass
                        : 'bg-[var(--bg-surface-soft)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                data-testid="recall-next-btn"
                onClick={handleConfirmAndNext}
                className="ink-btn-primary h-10 px-5 rounded-lg text-sm font-bold inline-flex items-center gap-2"
              >
                <span>
                  {currentIdx + 1 < queue.length
                    ? `Complete & Next Topic (${currentIdx + 2}/${queue.length})`
                    : 'Complete Recall Session'}
                </span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};
