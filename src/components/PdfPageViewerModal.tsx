import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  X,
  Loader2,
  BookmarkPlus,
  Check,
  Link2,
  ExternalLink,
  BookOpen,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Columns2,
  Square,
  FolderInput,
  FileText,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type {
  PageKeywordMatch,
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  SketchStroke,
} from '../types/lamca';
import { formatFileSize } from '../lib/documentSearch';
import type { OpenedPdfHandle } from '../lib/pdfProcessor';
import { NotesVoiceToolbar } from './NotesVoiceToolbar';
import { NotebookSketchpad } from './NotebookSketchpad';

export interface LinkedDocJumpItem {
  id: string;
  title: string;
  label?: string;
  kind: 'pdf' | 'external';
  doc?: ResourcePdfIndexRecord;
  url?: string;
}

export interface PdfReassignOption {
  resourceId: string;
  resourceName: string;
  tabId: string;
  breadcrumb: string;
}

interface PdfPageViewerModalProps {
  doc: ResourcePdfIndexRecord | null;
  initialPage: number;
  keyword?: string;
  matchedPages?: PageKeywordMatch[];
  linkedDocs?: LinkedDocJumpItem[];
  resource?: ResourceNodeRecord | null;
  allResourceOptions?: PdfReassignOption[];
  loadBinary: (docId: string) => Promise<ArrayBuffer | null>;
  onPageChange?: (docId: string, pageNumber: number) => void;
  onOpenLinkedPdf?: (doc: ResourcePdfIndexRecord) => void;
  onCaptureNote?: (formattedNote: string) => void;
  onUpdateResourceNotes?: (resourceId: string, notes: string) => void;
  onUpdateResourceSketches?: (resourceId: string, sketches: SketchStroke[]) => void;
  onReassignPdf?: (
    docId: string,
    target: { resourceId: string; resourceName: string; tabId: string }
  ) => void;
  onClose: () => void;
}

interface CurlLeafState {
  key: number;
  direction: 'next' | 'prev';
  imageUrl: string | null;
  pageLabel: number;
}

function clampPageForDoc(rawPage: number, maxPages: number): number {
  return Math.max(1, Math.min(Math.max(1, maxPages), Math.round(rawPage || 1)));
}

function toSpreadLeftPage(page: number): number {
  return page % 2 === 1 ? page : Math.max(1, page - 1);
}

export const PdfPageViewerModal: React.FC<PdfPageViewerModalProps> = ({
  doc,
  initialPage,
  keyword,
  matchedPages = [],
  linkedDocs = [],
  resource = null,
  allResourceOptions = [],
  loadBinary,
  onPageChange,
  onOpenLinkedPdf,
  onCaptureNote,
  onUpdateResourceNotes,
  onUpdateResourceSketches,
  onReassignPdf,
  onClose,
}) => {
  const [pageNumber, setPageNumber] = useState(() =>
    clampPageForDoc(initialPage || 1, doc?.pageCount ?? 1)
  );
  const [scale, setScale] = useState(0.85);
  const [viewMode, setViewMode] = useState<'book' | 'single'>('book');
  const [notesPanelOpen, setNotesPanelOpen] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pdfHandle, setPdfHandle] = useState<PDFDocumentProxy | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [renderingPages, setRenderingPages] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captureDraft, setCaptureDraft] = useState('');
  const [captureSavedToast, setCaptureSavedToast] = useState(false);
  const [curlLeaf, setCurlLeaf] = useState<CurlLeafState | null>(null);

  // Reassign inline picker state
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassignTargetId, setReassignTargetId] = useState('');

  // Local notes draft synced with the active resource
  const [notesDraft, setNotesDraft] = useState(resource?.referenceNotes ?? '');
  const notesDraftRef = useRef(notesDraft);
  notesDraftRef.current = notesDraft;

  const modalShellRef = useRef<HTMLDivElement | null>(null);
  const leftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const curlTimerRef = useRef<number | null>(null);
  const captureToastTimerRef = useRef<number | null>(null);
  const latestPageRef = useRef(pageNumber);
  const persistedPageRef = useRef(pageNumber);
  latestPageRef.current = pageNumber;

  useEffect(() => {
    setNotesDraft(resource?.referenceNotes ?? '');
  }, [resource?.id, resource?.referenceNotes]);

  useEffect(() => {
    const clamped = clampPageForDoc(initialPage || 1, doc?.pageCount ?? 1);
    setPageNumber(clamped);
    latestPageRef.current = clamped;
    persistedPageRef.current = clamped;
    setReassignOpen(false);
    setReassignTargetId('');
  }, [doc?.id, doc?.pageCount, initialPage]);

  // Clear any pending curl or capture-toast timers on unmount
  useEffect(() => {
    return () => {
      if (curlTimerRef.current !== null) {
        window.clearTimeout(curlTimerRef.current);
      }
      if (captureToastTimerRef.current !== null) {
        window.clearTimeout(captureToastTimerRef.current);
      }
    };
  }, []);

  // Sync native browser Fullscreen API state when user presses Esc or browser exits fullscreen
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (isFullscreen) {
      setIsFullscreen(false);
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        try {
          await document.exitFullscreen();
        } catch {
          // Visual fullscreen already exited
        }
      }
      return;
    }
    setIsFullscreen(true);
    const el = modalShellRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
      } catch {
        // Fallback edge-to-edge fixed viewport mode stays active inside iframes
      }
    }
  }, [isFullscreen]);

  // Persist reading position whenever page changes, and flush immediately on close/unmount
  useEffect(() => {
    if (!doc || !onPageChange) return;
    const docId = doc.id;
    const timer = window.setTimeout(() => {
      persistedPageRef.current = pageNumber;
      onPageChange(docId, pageNumber);
    }, 180);
    return () => {
      window.clearTimeout(timer);
    };
  }, [doc?.id, pageNumber, onPageChange]);

  useEffect(() => {
    if (!doc || !onPageChange) return;
    const docId = doc.id;
    return () => {
      if (latestPageRef.current !== persistedPageRef.current) {
        persistedPageRef.current = latestPageRef.current;
        onPageChange(docId, latestPageRef.current);
      }
    };
  }, [doc?.id, onPageChange]);

  // Load PDF binary when modal opens for a document
  useEffect(() => {
    if (!doc) {
      setPdfHandle(null);
      return;
    }

    let cancelled = false;
    let activeOpened: OpenedPdfHandle | null = null;
    setLoadingDoc(true);
    setError(null);
    setPdfHandle(null);

    loadBinary(doc.id)
      .then(async (buffer) => {
        if (cancelled) return;
        if (!buffer) {
          setError('PDF binary could not be found in local storage.');
          return;
        }
        const { openPdfDocumentHandle } = await import('../lib/pdfProcessor');
        const opened = await openPdfDocumentHandle(buffer);
        if (cancelled) {
          await opened.destroy();
          return;
        }
        activeOpened = opened;
        setPdfHandle(opened.pdf);
        setPageNumber((p) => clampPageForDoc(p, opened.pdf.numPages));
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to open PDF document.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDoc(false);
      });

    return () => {
      cancelled = true;
      if (activeOpened) {
        activeOpened.destroy().catch(() => undefined);
      }
    };
  }, [doc?.id, loadBinary]);

  const totalPages = pdfHandle?.numPages ?? doc?.pageCount ?? 1;

  const { leftPage, rightPage } = useMemo(() => {
    if (viewMode === 'single') {
      return { leftPage: clampPageForDoc(pageNumber, totalPages), rightPage: null as number | null };
    }
    const left = clampPageForDoc(toSpreadLeftPage(pageNumber), totalPages);
    const right = left + 1 <= totalPages ? left + 1 : null;
    return { leftPage: left, rightPage: right };
  }, [viewMode, pageNumber, totalPages]);

  // Render active page(s) onto high-DPI canvas(es)
  useEffect(() => {
    if (!pdfHandle || !leftCanvasRef.current) return;

    let cancelled = false;
    const activeTasks: Array<{ cancel: () => void }> = [];
    setRenderingPages(true);

    const renderSinglePage = async (
      pageNum: number,
      canvas: HTMLCanvasElement
    ): Promise<void> => {
      const page = await pdfHandle.getPage(pageNum);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const context = canvas.getContext('2d');
      if (!context) return;

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
      const task = page.render({
        canvasContext: context,
        canvas,
        viewport,
        transform,
      });
      activeTasks.push(task);
      await task.promise;
    };

    const jobs: Promise<void>[] = [renderSinglePage(leftPage, leftCanvasRef.current)];
    if (rightPage !== null && rightCanvasRef.current) {
      jobs.push(renderSinglePage(rightPage, rightCanvasRef.current));
    }

    Promise.all(jobs)
      .catch((err) => {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          setError(err instanceof Error ? err.message : 'Failed to render PDF page.');
        }
      })
      .finally(() => {
        if (!cancelled) setRenderingPages(false);
      });

    return () => {
      cancelled = true;
      for (const task of activeTasks) {
        try {
          task.cancel();
        } catch {
          // ignore cancellation race
        }
      }
    };
  }, [pdfHandle, leftPage, rightPage, scale]);

  const triggerCurl = useCallback((direction: 'next' | 'prev') => {
    const sourceCanvas =
      direction === 'next' ? rightCanvasRef.current ?? leftCanvasRef.current : leftCanvasRef.current;
    let imageUrl: string | null = null;
    if (sourceCanvas && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
      try {
        imageUrl = sourceCanvas.toDataURL('image/png');
      } catch {
        imageUrl = null;
      }
    }
    const turningPage = direction === 'next' ? rightPage ?? leftPage : leftPage;
    if (curlTimerRef.current !== null) {
      window.clearTimeout(curlTimerRef.current);
    }
    setCurlLeaf({
      key: Date.now(),
      direction,
      imageUrl,
      pageLabel: turningPage,
    });
    curlTimerRef.current = window.setTimeout(() => {
      setCurlLeaf(null);
      curlTimerRef.current = null;
    }, 540);
  }, [leftPage, rightPage]);

  const canGoPrev = viewMode === 'book' ? leftPage > 1 : pageNumber > 1;
  const canGoNext =
    viewMode === 'book'
      ? (rightPage ?? leftPage) < totalPages
      : pageNumber < totalPages;

  const goPrev = useCallback(() => {
    if (!canGoPrev) return;
    triggerCurl('prev');
    setPageNumber((p) => {
      if (viewMode === 'book') {
        const curLeft = toSpreadLeftPage(p);
        return Math.max(1, curLeft - 2);
      }
      return Math.max(1, p - 1);
    });
  }, [canGoPrev, triggerCurl, viewMode]);

  const goNext = useCallback(() => {
    if (!canGoNext) return;
    triggerCurl('next');
    setPageNumber((p) => {
      if (viewMode === 'book') {
        const curLeft = toSpreadLeftPage(p);
        return Math.min(totalPages, curLeft + 2);
      }
      return Math.min(totalPages, p + 1);
    });
  }, [canGoNext, triggerCurl, viewMode, totalPages]);

  const jumpToPage = useCallback(
    (targetPage: number) => {
      const clamped = clampPageForDoc(targetPage, totalPages);
      if (clamped !== pageNumber) {
        const changesSpread =
          viewMode !== 'book' || toSpreadLeftPage(clamped) !== leftPage;
        if (changesSpread) {
          triggerCurl(clamped > pageNumber ? 'next' : 'prev');
        }
        setPageNumber(clamped);
      }
    },
    [pageNumber, totalPages, viewMode, leftPage, triggerCurl]
  );

  // Keyboard navigation (Escape, ArrowLeft, ArrowRight, F for fullscreen)
  useEffect(() => {
    if (!doc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (inInput) {
          target?.blur();
        } else if (isFullscreen) {
          void toggleFullscreen();
        } else {
          onClose();
        }
      } else if (!inInput && e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (!inInput && e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (!inInput && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        void toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [doc, goPrev, goNext, isFullscreen, toggleFullscreen, onClose]);

  const currentMatch = useMemo(() => {
    if (matchedPages.length === 0) return null;
    return (
      matchedPages.find((m) => m.pageNumber === leftPage || m.pageNumber === rightPage) ??
      matchedPages.find((m) => m.pageNumber === pageNumber) ??
      null
    );
  }, [matchedPages, leftPage, rightPage, pageNumber]);

  const commitNotes = useCallback(
    (nextText: string) => {
      setNotesDraft(nextText);
      if (resource && onUpdateResourceNotes) {
        onUpdateResourceNotes(resource.id, nextText);
      }
    },
    [resource, onUpdateResourceNotes]
  );

  const handleAppendTranscript = useCallback(
    (transcript: string) => {
      const base = notesDraftRef.current.trimEnd();
      const next = base ? `${base}\n${transcript}` : transcript;
      commitNotes(next);
    },
    [commitNotes]
  );

  const handleCaptureSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!doc || !captureDraft.trim()) return;
    const pageLabel =
      viewMode === 'book' && rightPage !== null ? `p.${leftPage}-${rightPage}` : `p.${leftPage}`;
    const formatted = `[${doc.fileName} · ${pageLabel}] ${captureDraft.trim()}`;
    if (resource && onUpdateResourceNotes) {
      const base = notesDraftRef.current.trimEnd();
      const next = base ? `${base}\n${formatted}` : formatted;
      commitNotes(next);
    } else if (onCaptureNote) {
      onCaptureNote(formatted);
    }
    setCaptureDraft('');
    setCaptureSavedToast(true);
    if (captureToastTimerRef.current !== null) {
      window.clearTimeout(captureToastTimerRef.current);
    }
    captureToastTimerRef.current = window.setTimeout(() => {
      setCaptureSavedToast(false);
      captureToastTimerRef.current = null;
    }, 2400);
  };

  const reassignChoices = useMemo(
    () => (doc ? allResourceOptions.filter((opt) => opt.resourceId !== doc.resourceId) : []),
    [allResourceOptions, doc?.resourceId]
  );

  useEffect(() => {
    if (!reassignOpen) return;
    if (reassignChoices.length === 0) {
      setReassignOpen(false);
      setReassignTargetId('');
    } else if (!reassignChoices.some((opt) => opt.resourceId === reassignTargetId)) {
      setReassignTargetId(reassignChoices[0].resourceId);
    }
  }, [reassignOpen, reassignChoices, reassignTargetId]);

  if (!doc) return null;
  const pageIndicatorText =
    viewMode === 'book' && rightPage !== null
      ? `Pages ${leftPage}–${rightPage} / ${totalPages}`
      : `Page ${leftPage} / ${totalPages}`;

  const hasRightNotesStudio = Boolean(resource && onUpdateResourceNotes);

  return (
    <div
      data-testid="pdf-page-viewer-modal"
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/70 ${
        isFullscreen ? 'p-0' : 'p-2 sm:p-3.5'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={`Book PDF Reader: ${doc.fileName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isFullscreen) onClose();
      }}
    >
      <div
        ref={modalShellRef}
        data-fullscreen={isFullscreen ? 'true' : 'false'}
        className={`ink-card flex flex-col overflow-hidden bg-[var(--bg-canvas)] ${
          isFullscreen
            ? 'w-screen h-screen max-w-none rounded-none border-0'
            : 'w-full max-w-[1440px] h-[94vh] rounded-xl'
        }`}
      >
        {/* Top Book Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent-amber-soft)] border border-[var(--border-ink)] flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4 text-[var(--accent-amber)]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--ink-muted)] truncate">
                {doc.resource} <span aria-hidden="true">·</span> {formatFileSize(doc.sizeBytes)} · Open Book Reader
              </div>
              <h2 className="text-base font-bold text-[var(--ink-primary)] truncate leading-tight">
                {doc.fileName}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {/* Page / Spread Step Controls */}
            <div className="inline-flex items-center gap-1 px-1.5 h-8 bg-[var(--bg-surface-soft)] border border-[var(--border-ink)] rounded-md">
              <button
                type="button"
                data-testid="pdf-prev-page-btn"
                disabled={!canGoPrev}
                onClick={goPrev}
                aria-label="Previous spread"
                className="p-1 text-[var(--ink-primary)] disabled:opacity-35 hover:text-[var(--accent-blue)]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span
                data-testid="pdf-viewer-page-indicator"
                className="px-1.5 tabular-nums text-xs font-bold text-[var(--ink-primary)] whitespace-nowrap"
              >
                {pageIndicatorText}
              </span>
              <button
                type="button"
                data-testid="pdf-next-page-btn"
                disabled={!canGoNext}
                onClick={goNext}
                aria-label="Next spread"
                className="p-1 text-[var(--ink-primary)] disabled:opacity-35 hover:text-[var(--accent-blue)]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Book / Single Page Toggle */}
            <button
              type="button"
              data-testid="pdf-view-mode-btn"
              onClick={() => setViewMode((m) => (m === 'book' ? 'single' : 'book'))}
              title={viewMode === 'book' ? 'Switch to single page view' : 'Switch to 2-page open book view'}
              className="inline-flex items-center gap-1 h-8 px-2 text-xs font-bold bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] hover:border-[var(--border-ink)] rounded-md text-[var(--ink-primary)]"
            >
              {viewMode === 'book' ? (
                <>
                  <Columns2 className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
                  <span className="hidden md:inline">2-Page Book</span>
                </>
              ) : (
                <>
                  <Square className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
                  <span className="hidden md:inline">Single Page</span>
                </>
              )}
            </button>

            {/* Zoom Controls */}
            <div className="hidden sm:inline-flex items-center gap-0.5 px-1 h-8 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-md">
              <button
                type="button"
                onClick={() => setScale((s) => Math.max(0.55, Number((s - 0.15).toFixed(2))))}
                aria-label="Zoom out PDF page"
                className="p-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="w-10 text-center tabular-nums text-xs font-bold text-[var(--ink-primary)]">
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))}
                aria-label="Zoom in PDF page"
                className="p-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Reassign PDF to another Resource */}
            {onReassignPdf && reassignChoices.length > 0 && (
              <button
                type="button"
                data-testid="pdf-viewer-reassign-btn"
                onClick={() => {
                  setReassignOpen((v) => !v);
                  if (!reassignTargetId && reassignChoices[0]) {
                    setReassignTargetId(reassignChoices[0].resourceId);
                  }
                }}
                title="Move this PDF to another Resource note"
                className={`inline-flex items-center gap-1 h-8 px-2 text-xs font-bold rounded-md border transition-colors ${
                  reassignOpen
                    ? 'bg-[var(--accent-amber-soft)] text-[var(--ink-primary)] border-[var(--border-ink)]'
                    : 'bg-[var(--bg-surface-soft)] text-[var(--ink-primary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                }`}
              >
                <FolderInput className="w-3.5 h-3.5 text-[var(--accent-amber)]" aria-hidden="true" />
                <span className="hidden lg:inline">Move PDF</span>
              </button>
            )}

            {/* Toggle Right-Side Notes Panel */}
            {hasRightNotesStudio && (
              <button
                type="button"
                data-testid="pdf-toggle-notes-btn"
                onClick={() => setNotesPanelOpen((o) => !o)}
                title={notesPanelOpen ? 'Hide Notebook Notes panel' : 'Show Notebook Notes panel'}
                className={`inline-flex items-center gap-1 h-8 px-2 text-xs font-bold rounded-md border transition-colors ${
                  notesPanelOpen
                    ? 'bg-[var(--accent-blue-soft)] text-[var(--accent-blue)] border-[var(--border-ink)]'
                    : 'bg-[var(--bg-surface-soft)] text-[var(--ink-primary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                }`}
              >
                {notesPanelOpen ? (
                  <PanelRightClose className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span className="hidden md:inline">Notes</span>
              </button>
            )}

            {/* Full Screen Mode Toggle */}
            <button
              type="button"
              data-testid="pdf-fullscreen-btn"
              onClick={() => void toggleFullscreen()}
              title={isFullscreen ? 'Exit full screen (F)' : 'Full screen book mode (F)'}
              aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
              className={`inline-flex items-center gap-1 h-8 px-2 text-xs font-bold rounded-md border transition-colors ${
                isFullscreen
                  ? 'bg-[var(--accent-blue)] text-white dark:text-[#11151C] border-[var(--border-ink)]'
                  : 'bg-[var(--bg-surface-soft)] text-[var(--ink-primary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
              }`}
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close PDF viewer"
              className="ink-btn p-1.5 rounded-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inline Reassign PDF Bar */}
        {reassignOpen && onReassignPdf && reassignChoices.length > 0 && (
          <div className="px-4 py-2 bg-[var(--accent-amber-soft)] border-b border-[var(--border-ink)] flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-[var(--ink-primary)]">
              Reassign “{doc.fileName}” to another Resource note:
            </span>
            <select
              data-testid="pdf-viewer-reassign-select"
              value={reassignTargetId || reassignChoices[0]?.resourceId || ''}
              onChange={(e) => setReassignTargetId(e.target.value)}
              className="h-7 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-ink)] text-xs font-bold text-[var(--ink-primary)]"
            >
              {reassignChoices.map((opt) => (
                <option key={opt.resourceId} value={opt.resourceId}>
                  {opt.breadcrumb}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="pdf-viewer-reassign-confirm"
              onClick={() => {
                const chosen =
                  reassignChoices.find((o) => o.resourceId === reassignTargetId) ??
                  reassignChoices[0];
                if (!chosen) return;
                onReassignPdf(doc.id, {
                  resourceId: chosen.resourceId,
                  resourceName: chosen.resourceName,
                  tabId: chosen.tabId,
                });
                setReassignOpen(false);
              }}
              className="ink-btn-primary h-7 px-3 rounded-md text-xs font-bold"
            >
              Move PDF
            </button>
            <button
              type="button"
              onClick={() => setReassignOpen(false)}
              className="text-xs font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] px-1"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Linked Docs Ribbon */}
        {linkedDocs.length > 0 && (
          <div className="px-4 py-1.5 bg-[var(--bg-surface-soft)] border-b border-[var(--border-subtle)] flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 font-bold text-[var(--ink-secondary)]">
              <Link2 className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
              <span>Linked docs:</span>
            </span>
            {linkedDocs.map((item) =>
              item.kind === 'pdf' && item.doc && onOpenLinkedPdf ? (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenLinkedPdf(item.doc!)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-ink)] font-bold text-[var(--ink-primary)] hover:text-[var(--accent-blue)]"
                >
                  <BookOpen className="w-3 h-3" aria-hidden="true" />
                  <span>{item.title}</span>
                  {item.label && (
                    <span className="font-normal text-[var(--ink-muted)]">({item.label})</span>
                  )}
                </button>
              ) : item.url ? (
                <a
                  key={item.id}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-ink)] font-bold text-[var(--ink-primary)] hover:text-[var(--accent-blue)]"
                >
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  <span>{item.title}</span>
                  {item.label && (
                    <span className="font-normal text-[var(--ink-muted)]">({item.label})</span>
                  )}
                </a>
              ) : null
            )}
          </div>
        )}

        {/* Keyword Match Strip */}
        {keyword && matchedPages.length > 0 && (
          <div className="px-4 py-2 bg-[var(--bg-surface-soft)] border-b border-[var(--border-subtle)] space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-[var(--ink-secondary)]">
                Matches for <strong className="text-[var(--ink-primary)] font-bold">“{keyword}”</strong>:
              </span>
              {matchedPages.slice(0, 12).map((pm) => {
                const active = pm.pageNumber === leftPage || pm.pageNumber === rightPage;
                return (
                  <button
                    key={pm.pageNumber}
                    type="button"
                    onClick={() => jumpToPage(pm.pageNumber)}
                    className={`px-2 py-0.5 rounded tabular-nums text-xs font-bold border transition-colors ${
                      active
                        ? 'bg-[var(--accent-blue)] text-white dark:text-[#11151C] border-[var(--border-ink)]'
                        : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                    }`}
                  >
                    p.{pm.pageNumber} ({pm.hitCount})
                  </button>
                );
              })}
            </div>
            {currentMatch && (
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                {currentMatch.segments.map((seg, i) =>
                  seg.match ? (
                    <mark
                      key={i}
                      className="bg-[var(--accent-amber-soft)] text-[var(--ink-primary)] px-0.5 rounded-sm font-bold"
                    >
                      {seg.text}
                    </mark>
                  ) : (
                    <span key={i}>{seg.text}</span>
                  )
                )}
              </p>
            )}
          </div>
        )}

        {/* Main Split Body: Open Book Spread (Left) + Notebook Notes Panel (Right) */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Open Book Viewport */}
          <div className="flex-1 min-w-0 overflow-auto notebook-paper flex flex-col items-center justify-start p-4 sm:p-6 relative">
            {error ? (
              <div className="my-auto max-w-md text-center space-y-3 ink-card rounded-xl p-5">
                <p className="text-sm font-semibold text-[var(--accent-coral)]">{error}</p>
                <button
                  type="button"
                  onClick={onClose}
                  className="ink-btn h-8 px-3.5 text-xs font-bold rounded-md"
                >
                  Close Viewer
                </button>
              </div>
            ) : loadingDoc ? (
              <div className="my-auto flex items-center gap-2 text-sm font-semibold text-[var(--ink-secondary)]">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-blue)]" aria-hidden="true" />
                <span>Opening your book…</span>
              </div>
            ) : (
              <div className="book-stage my-auto flex flex-col items-center gap-3">
                {/* Hardcover Bound Book Shell */}
                <div
                  data-testid="pdf-book-spread"
                  className="book-spread relative rounded-xl p-2 sm:p-2.5 bg-[#3D3129] dark:bg-[#191F2B] border-2 border-[var(--border-ink)]"
                >
                  {renderingPages && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/15 z-30 rounded-xl pointer-events-none">
                      <div className="px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-ink)] inline-flex items-center gap-2 text-xs font-bold text-[var(--ink-primary)]">
                        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-blue)]" aria-hidden="true" />
                        <span>Turning page…</span>
                      </div>
                    </div>
                  )}

                  <div className="relative flex items-stretch bg-[#FAF6EE] rounded-lg overflow-hidden border border-[#2C241E]/40">
                    {/* Left Page Leaf */}
                    <div className="relative flex flex-col items-center justify-center bg-white">
                      <canvas
                        ref={leftCanvasRef}
                        data-testid="pdf-viewer-canvas"
                        className="block max-w-full h-auto bg-white"
                      />
                      {/* Spine Shadow on Right Edge of Left Page (when in 2-page book mode) */}
                      {viewMode === 'book' && (
                        <div
                          aria-hidden="true"
                          className="book-spine-shadow-left pointer-events-none absolute inset-y-0 right-0 w-9 z-10"
                        />
                      )}
                      {/* Clickable left corner area to turn back */}
                      {canGoPrev && (
                        <button
                          type="button"
                          onClick={goPrev}
                          aria-label="Turn to previous page"
                          title="Previous spread (←)"
                          className="group absolute inset-y-0 left-0 w-12 z-20 flex items-center justify-start pl-1.5 opacity-0 hover:opacity-100 focus:opacity-100 transition-opacity bg-gradient-to-r from-black/15 to-transparent"
                        >
                          <span className="w-7 h-7 rounded-full bg-[var(--bg-surface)]/95 border border-[var(--border-ink)] flex items-center justify-center text-[var(--ink-primary)] shadow">
                            <ChevronLeft className="w-4 h-4" />
                          </span>
                        </button>
                      )}
                      <div className="absolute bottom-1.5 left-3 z-10 px-1.5 py-0.5 rounded bg-black/55 text-white text-[11px] font-bold pointer-events-none">
                        p. {leftPage}
                      </div>
                    </div>

                    {/* Center Book Spine Seam + Right Page Leaf (2-Page Book Mode) */}
                    {viewMode === 'book' && (
                      <>
                        <div
                          aria-hidden="true"
                          className="w-[3px] shrink-0 bg-gradient-to-r from-[#2B221B]/45 via-[#181410]/70 to-[#2B221B]/35 z-20"
                        />
                        <div className="relative flex flex-col items-center justify-center bg-[#FDFBF7] min-w-[260px]">
                          {rightPage !== null ? (
                            <>
                              <canvas
                                ref={rightCanvasRef}
                                data-testid="pdf-viewer-canvas-right"
                                className="block max-w-full h-auto bg-white"
                              />
                              <div
                                aria-hidden="true"
                                className="book-spine-shadow-right pointer-events-none absolute inset-y-0 left-0 w-9 z-10"
                              />
                              {canGoNext && (
                                <button
                                  type="button"
                                  onClick={goNext}
                                  aria-label="Turn to next page"
                                  title="Next spread (→)"
                                  className="group absolute inset-y-0 right-0 w-12 z-20 flex items-center justify-end pr-1.5 opacity-0 hover:opacity-100 focus:opacity-100 transition-opacity bg-gradient-to-l from-black/15 to-transparent"
                                >
                                  <span className="w-7 h-7 rounded-full bg-[var(--bg-surface)]/95 border border-[var(--border-ink)] flex items-center justify-center text-[var(--ink-primary)] shadow">
                                    <ChevronRight className="w-4 h-4" />
                                  </span>
                                </button>
                              )}
                              <div className="absolute bottom-1.5 right-3 z-10 px-1.5 py-0.5 rounded bg-black/55 text-white text-[11px] font-bold pointer-events-none">
                                p. {rightPage}
                              </div>
                            </>
                          ) : (
                            <div className="relative w-full h-full min-h-[380px] flex flex-col items-center justify-center p-8 text-center notebook-paper select-none">
                              <div
                                aria-hidden="true"
                                className="book-spine-shadow-right pointer-events-none absolute inset-y-0 left-0 w-9"
                              />
                              <BookOpen className="w-7 h-7 text-[var(--ink-muted)] mb-2" aria-hidden="true" />
                              <p className="text-sm font-bold text-[var(--ink-secondary)]">End of Document</p>
                              <p className="text-xs text-[var(--ink-muted)] mt-1 max-w-[180px]">
                                Jot takeaways or sketch a diagram in the Notebook Notes panel on the right.
                              </p>
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {/* 3D Page-Curl Overlay Leaf */}
                    {curlLeaf && (
                      <div
                        key={curlLeaf.key}
                        data-testid="pdf-page-curl-leaf"
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-y-0 z-30 overflow-hidden bg-[#FDFBF7] border border-[#2C241E]/25 ${
                          viewMode === 'book'
                            ? curlLeaf.direction === 'next'
                              ? 'left-1/2 right-0 book-curl-leaf-next'
                              : 'left-0 right-1/2 book-curl-leaf-prev'
                            : curlLeaf.direction === 'next'
                              ? 'inset-0 book-curl-leaf-next'
                              : 'inset-0 book-curl-leaf-prev'
                        }`}
                      >
                        {curlLeaf.imageUrl ? (
                          <img
                            src={curlLeaf.imageUrl}
                            alt=""
                            className="w-full h-full object-contain bg-white"
                          />
                        ) : (
                          <div className="w-full h-full notebook-paper flex items-center justify-center text-xs font-bold text-[var(--ink-muted)]">
                            Page {curlLeaf.pageLabel}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Subtle Page Navigation Hint Bar under the Book */}
                <div className="flex items-center gap-3 text-xs text-[var(--ink-muted)]">
                  <span>Use ← / → arrows or click page edges to flip</span>
                  <span aria-hidden="true">·</span>
                  <span>Press F for Full Screen</span>
                </div>
              </div>
            )}
          </div>

          {/* Right-Side Notebook Notes Panel (shifted to right alongside the open book) */}
          {hasRightNotesStudio && notesPanelOpen && resource && (
            <aside
              data-testid="pdf-right-notes-panel"
              aria-label="Notebook Notes"
              className="w-full lg:w-[350px] xl:w-[385px] shrink-0 bg-[var(--bg-surface)] border-t lg:border-t-0 lg:border-l border-[var(--border-ink)] flex flex-col overflow-hidden"
            >
              <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-secondary)]">
                      Notebook Notes
                    </div>
                    <div className="text-sm font-bold text-[var(--ink-primary)] truncate">
                      {resource.name}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setNotesPanelOpen(false)}
                  aria-label="Collapse notes panel"
                  className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded"
                >
                  <PanelRightClose className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
                {/* Voice Dictation & Read-Aloud */}
                <NotesVoiceToolbar
                  notesText={notesDraft}
                  contextKey={`book-pdf-${resource.id}`}
                  onAppendTranscript={handleAppendTranscript}
                  compact
                />

                {/* Full Notebook Notes Textarea */}
                <div>
                  <textarea
                    data-testid="pdf-book-notes-textarea"
                    value={notesDraft}
                    onChange={(e) => commitNotes(e.target.value)}
                    rows={10}
                    placeholder={`Write your study notes for ${resource.name} while reading…`}
                    className="w-full px-3 py-2.5 text-sm leading-relaxed bg-[var(--bg-canvas)] border border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-blue)]/40 resize-y min-h-[190px]"
                  />
                </div>

                {/* Expandable Inline Sketchpad */}
                {onUpdateResourceSketches && (
                  <NotebookSketchpad
                    strokes={resource.referenceSketches ?? []}
                    onChange={(next) => onUpdateResourceSketches(resource.id, next)}
                    heightPx={190}
                    label="Notebook Sketch"
                  />
                )}
              </div>

              {/* Quick Page Quote Stamp inside Right Panel */}
              <form
                onSubmit={handleCaptureSubmit}
                className="p-3 bg-[var(--bg-surface-soft)] border-t border-[var(--border-subtle)] space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs font-bold text-[var(--ink-secondary)]">
                  <span className="inline-flex items-center gap-1">
                    <BookmarkPlus className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
                    <span>Stamp takeaway ({viewMode === 'book' && rightPage ? `p.${leftPage}–${rightPage}` : `p.${leftPage}`})</span>
                  </span>
                  {captureSavedToast && (
                    <span className="inline-flex items-center gap-1 text-[var(--accent-sage)]">
                      <Check className="w-3.5 h-3.5" />
                      Saved
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    data-testid="pdf-capture-note-input"
                    type="text"
                    value={captureDraft}
                    onChange={(e) => setCaptureDraft(e.target.value)}
                    placeholder={`Quote or takeaway from page ${leftPage}…`}
                    className="flex-1 h-8 px-2.5 text-xs bg-[var(--bg-surface)] border border-[var(--border-ink)] rounded-md text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    data-testid="pdf-capture-note-btn"
                    disabled={!captureDraft.trim()}
                    className="ink-btn-primary h-8 px-3 text-xs font-bold rounded-md disabled:opacity-40 shrink-0"
                  >
                    Stamp
                  </button>
                </div>
              </form>
            </aside>
          )}
        </div>

        {/* Fallback Quick-Capture Note Bar when right-side resource panel is unavailable or hidden */}
        {onCaptureNote && (!hasRightNotesStudio || !notesPanelOpen) && (
          <form
            onSubmit={handleCaptureSubmit}
            className="px-4 py-2 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex items-center gap-2"
          >
            <BookmarkPlus className="w-4 h-4 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline text-xs font-bold text-[var(--ink-secondary)] shrink-0">
              {viewMode === 'book' && rightPage ? `p.${leftPage}–${rightPage}` : `p.${leftPage}`}
            </span>
            <input
              data-testid="pdf-capture-note-input"
              type="text"
              value={captureDraft}
              onChange={(e) => setCaptureDraft(e.target.value)}
              placeholder={`Jot a takeaway from page ${leftPage} straight into ${doc.resource} notes…`}
              className="flex-1 h-9 px-3 text-xs bg-[var(--bg-surface-soft)] border border-[var(--border-ink)] rounded-md text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            {captureSavedToast ? (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--accent-sage)] font-bold shrink-0 px-2">
                <Check className="w-3.5 h-3.5" />
                <span>Saved</span>
              </span>
            ) : (
              <button
                type="submit"
                data-testid="pdf-capture-note-btn"
                disabled={!captureDraft.trim()}
                className="ink-btn-primary h-9 px-3.5 text-xs font-bold rounded-md disabled:opacity-40 shrink-0"
              >
                Save Note
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
