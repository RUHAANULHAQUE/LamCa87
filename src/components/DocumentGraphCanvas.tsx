import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Upload,
  Search,
  ZoomIn,
  ZoomOut,
  Maximize2,
  X,
  Trash2,
  BookOpen,
  Loader2,
  Link2,
  ExternalLink,
  Plus,
  LayoutGrid,
  Unlink,
  ArrowRight,
  FolderInput,
} from 'lucide-react';
import type {
  BoardDocRecord,
  DocBoardPosition,
  DocumentLinkRecord,
  PageKeywordMatch,
  ResourceLinkKind,
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
} from '../types/lamca';
import {
  buildKeywordGraphLayout,
  formatFileSize,
  searchResourceDocuments,
} from '../lib/documentSearch';
import { normalizeExternalUrl } from '../lib/masteryEngine';
import type { PdfUploadProgress } from '../hooks/useDocumentLibrary';

export interface UnifiedDocCard {
  nodeId: string; // pdf:<id> | ext:<resId>:<linkId> | doc:<id>
  kind: 'pdf' | 'resource-link' | 'board-doc';
  title: string;
  subtitle: string;
  resourceName: string | null;
  resourceId: string | null;
  url?: string;
  pdf?: ResourcePdfIndexRecord;
  boardDoc?: BoardDocRecord;
  lastPageNumber?: number;
}

interface DocumentGraphCanvasProps {
  resources: ResourceNodeRecord[];
  documents: ResourcePdfIndexRecord[];
  boardDocs: BoardDocRecord[];
  docLinks: DocumentLinkRecord[];
  docBoardPositions: Record<string, DocBoardPosition>;
  loading: boolean;
  textsLoading?: boolean;
  uploadProgress: PdfUploadProgress | null;
  uploadError: string | null;
  uploadNotice: string | null;
  hasDockedTimer?: boolean;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onAttachPdf: (resourceId: string, resourceName: string, file: File) => Promise<unknown>;
  onRemoveDocument: (docId: string) => Promise<unknown>;
  onAddBoardDoc: (input: {
    title: string;
    url: string;
    kind: ResourceLinkKind;
    resourceId: string | null;
    note?: string;
  }) => void;
  onRemoveBoardDoc: (boardDocId: string) => void;
  onAddDocLink: (fromId: string, toId: string, label?: string) => void;
  onRemoveDocLink: (linkId: string) => void;
  onMoveCard: (nodeId: string, pos: DocBoardPosition) => void;
  onTidyLayout: (positions: Record<string, DocBoardPosition>) => void;
  onClearFeedback: () => void;
  onGoToMap: () => void;
  onOpenViewer: (payload: {
    doc: ResourcePdfIndexRecord;
    pageNumber: number;
    keyword?: string;
    matchedPages?: PageKeywordMatch[];
    resourceId?: string;
  }) => void;
  allResourceOptions?: Array<{
    resourceId: string;
    resourceName: string;
    tabId: string;
    breadcrumb: string;
  }>;
  onReassignPdf?: (
    docId: string,
    target: { resourceId: string; resourceName: string; tabId: string }
  ) => void;
}

const CARD_W = 248;
const CARD_H = 104;
const BOARD_W = 1320;
const BOARD_H = 820;

const KW_NODE_W = 186;
const KW_DOC_W = 234;
const KW_PAGE_W = 158;

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function computeDefaultPositions(cards: UnifiedDocCard[]): Record<string, DocBoardPosition> {
  const result: Record<string, DocBoardPosition> = {};
  const cols = Math.max(2, Math.min(3, Math.ceil(Math.sqrt(Math.max(cards.length, 1)))));
  const gapX = CARD_W + 172;
  const gapY = CARD_H + 116;
  const startX = 68;
  const startY = 92;

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    // Gentle organic stagger so it feels like a real desk / notebook board
    const offsetY = col % 2 === 1 ? 22 : 0;
    result[card.nodeId] = {
      x: startX + col * gapX,
      y: startY + row * gapY + offsetY,
    };
  });
  return result;
}

/** Curved hand-drawn style cubic path between the closest edges of two cards. */
function computeCardEdgePath(
  fromPos: DocBoardPosition,
  toPos: DocBoardPosition
): { d: string; midX: number; midY: number } {
  const fx = fromPos.x + CARD_W / 2;
  const fy = fromPos.y + CARD_H / 2;
  const tx = toPos.x + CARD_W / 2;
  const ty = toPos.y + CARD_H / 2;

  const dx = tx - fx;
  const dy = ty - fy;

  let x1 = fx;
  let y1 = fy;
  let x2 = tx;
  let y2 = ty;

  if (Math.abs(dx) >= Math.abs(dy)) {
    x1 = dx >= 0 ? fromPos.x + CARD_W : fromPos.x;
    x2 = dx >= 0 ? toPos.x : toPos.x + CARD_W;
  } else {
    y1 = dy >= 0 ? fromPos.y + CARD_H : fromPos.y;
    y2 = dy >= 0 ? toPos.y : toPos.y + CARD_H;
  }

  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  // Subtle curve bow perpendicular to the line
  const dist = Math.hypot(x2 - x1, y2 - y1) || 1;
  const bow = Math.min(34, dist * 0.14);
  const nx = -(y2 - y1) / dist;
  const ny = (x2 - x1) / dist;
  const cx = mx + nx * bow;
  const cy = my + ny * bow;

  const midX = 0.25 * x1 + 0.5 * cx + 0.25 * x2;
  const midY = 0.25 * y1 + 0.5 * cy + 0.25 * y2;

  return {
    d: `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`,
    midX,
    midY,
  };
}

export const DocumentGraphCanvas: React.FC<DocumentGraphCanvasProps> = ({
  resources,
  documents,
  boardDocs,
  docLinks,
  docBoardPositions,
  loading,
  textsLoading = false,
  uploadProgress,
  uploadError,
  uploadNotice,
  hasDockedTimer = false,
  searchInputRef,
  onAttachPdf,
  onRemoveDocument,
  onAddBoardDoc,
  onRemoveBoardDoc,
  onAddDocLink,
  onRemoveDocLink,
  onMoveCard,
  onTidyLayout,
  onClearFeedback,
  onGoToMap,
  onOpenViewer,
  allResourceOptions = [],
  onReassignPdf,
}) => {
  const [keyword, setKeyword] = useState('');
  const [reassignTargetId, setReassignTargetId] = useState('');
  const dockBottomClass = hasDockedTimer ? 'bottom-[76px]' : 'bottom-4';

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  // Dragging individual cards on the free-flowing board
  const [draggingCard, setDraggingCard] = useState<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    curX: number;
    curY: number;
    moved: boolean;
  } | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedPageNumber, setSelectedPageNumber] = useState<number | null>(null);

  // Interactive doc-to-doc linking mode
  const [linkSourceId, setLinkSourceId] = useState<string | null>(null);
  const [pendingLinkTargetId, setPendingLinkTargetId] = useState<string | null>(null);
  const [linkLabelDraft, setLinkLabelDraft] = useState('');

  // Add Web Doc popover state
  const [addDocOpen, setAddDocOpen] = useState(false);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [newDocUrl, setNewDocUrl] = useState('');
  const [newDocKind, setNewDocKind] = useState<ResourceLinkKind>('docs');
  const [newDocResourceId, setNewDocResourceId] = useState<string>('');
  const [newDocNote, setNewDocNote] = useState('');

  // Quick PDF upload target resource
  const [uploadResourceId, setUploadResourceId] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const localSearchRef = useRef<HTMLInputElement | null>(null);
  const resolvedSearchRef = searchInputRef ?? localSearchRef;

  const resourceById = useMemo(() => new Map(resources.map((r) => [r.id, r])), [resources]);

  // Build unified card list: PDFs + Resource External Links + Standalone Board Docs
  const cards = useMemo<UnifiedDocCard[]>(() => {
    const list: UnifiedDocCard[] = [];

    for (const doc of documents) {
      const ownerRes = doc.resourceId ? resourceById.get(doc.resourceId) : undefined;
      list.push({
        nodeId: `pdf:${doc.id}`,
        kind: 'pdf',
        title: doc.fileName,
        subtitle: `${doc.pageCount}p · ${formatFileSize(doc.sizeBytes)}`,
        resourceName: ownerRes?.name ?? doc.resource ?? null,
        resourceId: doc.resourceId ?? null,
        pdf: doc,
        lastPageNumber: doc.lastPageNumber,
      });
    }

    for (const res of resources) {
      for (const link of res.links) {
        list.push({
          nodeId: `ext:${res.id}:${link.id}`,
          kind: 'resource-link',
          title: link.title,
          subtitle: getHostname(link.url),
          resourceName: res.name,
          resourceId: res.id,
          url: link.url,
        });
      }
    }

    for (const bdoc of boardDocs) {
      const ownerRes = bdoc.resourceId ? resourceById.get(bdoc.resourceId) : undefined;
      list.push({
        nodeId: `doc:${bdoc.id}`,
        kind: 'board-doc',
        title: bdoc.title,
        subtitle: getHostname(bdoc.url),
        resourceName: ownerRes?.name ?? null,
        resourceId: bdoc.resourceId,
        url: bdoc.url,
        boardDoc: bdoc,
      });
    }

    return list;
  }, [documents, resources, boardDocs, resourceById]);

  const cardById = useMemo(() => new Map(cards.map((c) => [c.nodeId, c])), [cards]);

  // Keep selection valid if a card was deleted
  useEffect(() => {
    if (selectedNodeId && !cardById.has(selectedNodeId)) {
      setSelectedNodeId(null);
      setSelectedPageNumber(null);
    }
    if (linkSourceId && !cardById.has(linkSourceId)) {
      setLinkSourceId(null);
      setPendingLinkTargetId(null);
    }
  }, [cardById, selectedNodeId, linkSourceId]);

  // Compute effective positions (saved positions + sensible fallback grid + live drag override)
  const fallbackPositions = useMemo(() => computeDefaultPositions(cards), [cards]);

  const positions = useMemo(() => {
    const map: Record<string, DocBoardPosition> = {};
    for (const card of cards) {
      if (draggingCard && draggingCard.nodeId === card.nodeId) {
        map[card.nodeId] = { x: draggingCard.curX, y: draggingCard.curY };
      } else {
        map[card.nodeId] = docBoardPositions[card.nodeId] ?? fallbackPositions[card.nodeId] ?? { x: 80, y: 90 };
      }
    }
    return map;
  }, [cards, docBoardPositions, fallbackPositions, draggingCard]);

  // Visible doc-to-doc links (only where both endpoints exist on the board)
  const visibleLinks = useMemo(
    () => docLinks.filter((l) => cardById.has(l.fromId) && cardById.has(l.toId)),
    [docLinks, cardById]
  );

  // Keyword search across PDFs
  const searchResult = useMemo(
    () => searchResourceDocuments(documents, keyword),
    [documents, keyword]
  );

  const kwLayout = useMemo(
    () => (searchResult ? buildKeywordGraphLayout(searchResult) : null),
    [searchResult]
  );

  const selectedCard = selectedNodeId ? cardById.get(selectedNodeId) ?? null : null;

  const selectedDocMatch = useMemo(() => {
    if (!searchResult || !selectedCard?.pdf) return null;
    return searchResult.docMatches.find((m) => m.doc.id === selectedCard.pdf!.id) ?? null;
  }, [searchResult, selectedCard]);

  const selectedConnections = useMemo(() => {
    if (!selectedNodeId) return [];
    return visibleLinks
      .filter((l) => l.fromId === selectedNodeId || l.toId === selectedNodeId)
      .map((link) => {
        const isOutgoing = link.fromId === selectedNodeId;
        const otherId = isOutgoing ? link.toId : link.fromId;
        return {
          link,
          isOutgoing,
          otherCard: cardById.get(otherId)!,
        };
      })
      .filter((c) => Boolean(c.otherCard));
  }, [selectedNodeId, visibleLinks, cardById]);

  const totalPagesIndexed = useMemo(
    () => documents.reduce((sum, d) => sum + d.pageCount, 0),
    [documents]
  );

  // Escape closes linking mode -> popover -> drawer -> search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[role="dialog"]')) return;
      if (pendingLinkTargetId || linkSourceId) {
        setLinkSourceId(null);
        setPendingLinkTargetId(null);
        setLinkLabelDraft('');
      } else if (addDocOpen) {
        setAddDocOpen(false);
      } else if (selectedNodeId) {
        setSelectedNodeId(null);
        setSelectedPageNumber(null);
      } else if (keyword) {
        setKeyword('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingLinkTargetId, linkSourceId, addDocOpen, selectedNodeId, keyword]);

  const [newDocUrlError, setNewDocUrlError] = useState<string | null>(null);
  const draggingCardRef = useRef(draggingCard);
  draggingCardRef.current = draggingCard;
  const suppressClickNodeRef = useRef<string | null>(null);
  const isDraggingCard = draggingCard !== null;

  // Global pointer handlers for smooth card dragging (bound once per drag, not per pixel)
  useEffect(() => {
    if (!isDraggingCard) return;
    const onMove = (e: PointerEvent) => {
      const current = draggingCardRef.current;
      if (!current) return;
      const dx = (e.clientX - current.startClientX) / zoom;
      const dy = (e.clientY - current.startClientY) / zoom;
      const moved = current.moved || Math.abs(dx) > 4 || Math.abs(dy) > 4;
      const next = {
        ...current,
        curX: Math.round(current.origX + dx),
        curY: Math.round(current.origY + dy),
        moved,
      };
      draggingCardRef.current = next;
      setDraggingCard(next);
    };
    const onUp = () => {
      const current = draggingCardRef.current;
      if (current?.moved) {
        suppressClickNodeRef.current = current.nodeId;
        window.setTimeout(() => {
          if (suppressClickNodeRef.current === current.nodeId) {
            suppressClickNodeRef.current = null;
          }
        }, 120);
        onMoveCard(current.nodeId, { x: current.curX, y: current.curY });
      }
      draggingCardRef.current = null;
      setDraggingCard(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [isDraggingCard, zoom, onMoveCard]);

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleZoomStep = (delta: number) => {
    setZoom((z) => Math.max(0.55, Math.min(1.85, Number((z + delta).toFixed(2)))));
  };

  const handleBoardPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-doc-card="true"]')) return;
    setPanning(true);
    panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handleBoardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panning || !panStartRef.current) return;
    setPan({
      x: panStartRef.current.panX + (e.clientX - panStartRef.current.x),
      y: panStartRef.current.panY + (e.clientY - panStartRef.current.y),
    });
  };

  const handleBoardPointerUp = () => {
    setPanning(false);
    panStartRef.current = null;
  };

  const handleCardClick = (card: UnifiedDocCard) => {
    if (suppressClickNodeRef.current === card.nodeId || draggingCardRef.current?.moved) {
      suppressClickNodeRef.current = null;
      return;
    }

    // If we're picking a link target
    if (linkSourceId) {
      if (linkSourceId === card.nodeId) {
        setLinkSourceId(null);
        return;
      }
      setPendingLinkTargetId(card.nodeId);
      setLinkLabelDraft('');
      return;
    }

    setSelectedNodeId(card.nodeId);
    setSelectedPageNumber(card.lastPageNumber ?? null);
  };

  const handleConfirmDocLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkSourceId || !pendingLinkTargetId) return;
    onAddDocLink(linkSourceId, pendingLinkTargetId, linkLabelDraft.trim() || undefined);
    setLinkSourceId(null);
    setPendingLinkTargetId(null);
    setLinkLabelDraft('');
  };

  const handleAddBoardDocSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = newDocTitle.trim();
    const normalizedUrl = normalizeExternalUrl(newDocUrl);
    if (!trimmedTitle) return;
    if (!normalizedUrl) {
      setNewDocUrlError('Please enter a valid web link (for example https://example.com/notes).');
      return;
    }
    setNewDocUrlError(null);
    onAddBoardDoc({
      title: trimmedTitle,
      url: normalizedUrl,
      kind: newDocKind,
      resourceId: newDocResourceId || null,
      note: newDocNote.trim() || undefined,
    });
    setNewDocTitle('');
    setNewDocUrl('');
    setNewDocNote('');
    setAddDocOpen(false);
  };

  const handlePdfUploadClick = () => {
    setAddDocOpen(false);
    setNewDocUrlError(null);
    const target = resources.find((r) => r.id === uploadResourceId) ?? resources[0];
    if (!target) {
      onGoToMap();
      return;
    }
    setUploadResourceId(target.id);
    fileInputRef.current?.click();
  };

  const handleFileChosen = async (file: File | undefined | null) => {
    if (!file) return;
    setAddDocOpen(false);
    setNewDocUrlError(null);
    const target = resources.find((r) => r.id === uploadResourceId) ?? resources[0];
    if (!target) return;
    await onAttachPdf(target.id, target.name, file);
  };

  // Compute dynamic board bounds so arrows & dragged cards never clip
  const boardBounds = useMemo(() => {
    let maxX = BOARD_W;
    let maxY = BOARD_H;
    for (const pos of Object.values(positions)) {
      maxX = Math.max(maxX, pos.x + CARD_W + 180);
      maxY = Math.max(maxY, pos.y + CARD_H + 180);
    }
    return { w: maxX, h: maxY };
  }, [positions]);

  return (
    <div
      data-testid="document-graph-canvas"
      className="relative w-full h-full overflow-hidden notebook-paper select-none"
    >
      {/* Hidden PDF upload input */}
      <input
        ref={fileInputRef}
        data-testid="doc-graph-pdf-input"
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          void handleFileChosen(file);
        }}
      />

      {/* Top-Left Free-Flowing Board Toolbar */}
      <div className="absolute top-3 left-3 sm:left-4 z-20 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="add-board-doc-btn"
          onClick={() => {
            setAddDocOpen((v) => !v);
            setLinkSourceId(null);
            setPendingLinkTargetId(null);
          }}
          className="ink-btn-primary h-9 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Add Web Doc</span>
        </button>

        {resources.length > 0 && (
          <button
            type="button"
            disabled={Boolean(uploadProgress)}
            onClick={handlePdfUploadClick}
            className="ink-btn h-9 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
            <span>{uploadProgress ? 'Reading PDF…' : 'Attach PDF'}</span>
          </button>
        )}

        {cards.length >= 2 && !searchResult && (
          <button
            type="button"
            data-testid="link-docs-mode-btn"
            onClick={() => {
              if (linkSourceId) {
                setLinkSourceId(null);
                setPendingLinkTargetId(null);
              } else {
                const startId = selectedNodeId ?? cards[0].nodeId;
                setLinkSourceId(startId);
                setAddDocOpen(false);
              }
            }}
            className={`ink-btn h-9 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 ${
              linkSourceId
                ? 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]'
                : ''
            }`}
          >
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{linkSourceId ? 'Cancel linking' : 'Link two docs'}</span>
          </button>
        )}

        {cards.length > 0 && !searchResult && (
          <button
            type="button"
            onClick={() => {
              onTidyLayout(computeDefaultPositions(cards));
              handleResetView();
            }}
            title="Neatly arrange all cards"
            className="ink-btn h-9 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-[var(--ink-secondary)]" aria-hidden="true" />
            <span className="hidden sm:inline">Tidy</span>
          </button>
        )}
      </div>

      {/* Interactive Linking Guidance Banner */}
      {linkSourceId && !pendingLinkTargetId && (
        <div
          role="status"
          className="absolute top-14 left-3 sm:left-4 z-30 ink-card rounded-lg px-3.5 py-2 flex items-center gap-2.5 text-xs bg-[var(--accent-amber-soft)]"
        >
          <Link2 className="w-4 h-4 text-[var(--accent-amber)] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-[var(--ink-primary)]">
            Linking from <strong>{cardById.get(linkSourceId)?.title}</strong> — now click another doc card to draw a link.
          </span>
          <button
            type="button"
            onClick={() => setLinkSourceId(null)}
            className="text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] font-bold underline"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Confirm Link Label Bar */}
      {linkSourceId && pendingLinkTargetId && (
        <form
          onSubmit={handleConfirmDocLink}
          className="absolute top-14 left-3 sm:left-4 z-30 ink-card rounded-lg p-3 flex flex-wrap items-center gap-2 max-w-[92vw]"
        >
          <span className="text-xs font-bold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
            <span className="truncate max-w-[140px]">{cardById.get(linkSourceId)?.title}</span>
            <ArrowRight className="w-3.5 h-3.5 text-[var(--accent-blue)] shrink-0" />
            <span className="truncate max-w-[140px]">{cardById.get(pendingLinkTargetId)?.title}</span>
          </span>
          <input
            type="text"
            autoFocus
            value={linkLabelDraft}
            onChange={(e) => setLinkLabelDraft(e.target.value)}
            placeholder="Optional label (e.g. worked examples)"
            className="h-8 px-2.5 rounded-md bg-[var(--bg-surface-soft)] border border-[var(--border-ink)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none w-56"
          />
          <button type="submit" className="ink-btn-primary h-8 px-3 rounded-md text-xs font-bold">
            Save link
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingLinkTargetId(null);
              setLinkSourceId(null);
            }}
            className="h-8 px-2 text-xs font-semibold text-[var(--ink-secondary)]"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Add Web Doc Popover */}
      {addDocOpen && (
        <form
          data-testid="add-board-doc-form"
          onSubmit={handleAddBoardDocSubmit}
          className="absolute top-14 left-3 sm:left-4 z-30 w-[340px] max-w-[calc(100vw-24px)] ink-card rounded-xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl leading-none text-[var(--ink-primary)]">
              Pin a web doc or reading
            </h2>
            <button
              type="button"
              onClick={() => setAddDocOpen(false)}
              aria-label="Close form"
              className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <input
            type="text"
            required
            autoFocus
            value={newDocTitle}
            onChange={(e) => setNewDocTitle(e.target.value)}
            placeholder="Title (e.g. Lecture 4 Slides, Formula Sheet)"
            className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-surface-soft)] border border-[var(--border-ink)] text-xs font-semibold text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
          />

          <div className="space-y-1">
            <input
              type="text"
              required
              value={newDocUrl}
              onChange={(e) => {
                setNewDocUrl(e.target.value);
                if (newDocUrlError) setNewDocUrlError(null);
              }}
              placeholder="https://..."
              className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-surface-soft)] border border-[var(--border-ink)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            {newDocUrlError && (
              <p role="alert" className="text-[11px] font-semibold text-[var(--accent-coral)]">
                {newDocUrlError}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={newDocKind}
              onChange={(e) => setNewDocKind(e.target.value as ResourceLinkKind)}
              className="h-9 px-2 rounded-md bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--ink-primary)]"
            >
              <option value="docs">Notes / Docs</option>
              <option value="video">Video</option>
              <option value="article">Article</option>
              <option value="course">Course</option>
              <option value="repo">Code / Repo</option>
              <option value="other">Other</option>
            </select>

            <select
              value={newDocResourceId}
              onChange={(e) => setNewDocResourceId(e.target.value)}
              className="h-9 px-2 rounded-md bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--ink-primary)]"
            >
              <option value="">Standalone doc</option>
              {resources.map((r) => (
                <option key={r.id} value={r.id}>
                  Topic: {r.name}
                </option>
              ))}
            </select>
          </div>

          <input
            type="text"
            value={newDocNote}
            onChange={(e) => setNewDocNote(e.target.value)}
            placeholder="Short note (optional)"
            className="w-full h-8 px-2.5 rounded-md bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
          />

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setAddDocOpen(false)}
              className="h-8 px-2.5 text-xs font-semibold text-[var(--ink-secondary)]"
            >
              Cancel
            </button>
            <button type="submit" className="ink-btn-primary h-8 px-3.5 rounded-md text-xs font-bold">
              Pin to board
            </button>
          </div>
        </form>
      )}

      {/* Upload Status / Error / Notice Banner */}
      {(uploadProgress || uploadError || uploadNotice) && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-md">
          {uploadProgress ? (
            <div
              role="status"
              className="ink-card rounded-lg flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-[var(--ink-primary)]"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-blue)] shrink-0" />
              <span className="truncate">
                Reading {uploadProgress.fileName}
                {uploadProgress.totalPages > 0
                  ? ` · page ${uploadProgress.currentPage}/${uploadProgress.totalPages}`
                  : '…'}
              </span>
            </div>
          ) : uploadError ? (
            <div
              role="alert"
              data-testid="pdf-upload-error"
              className="ink-card rounded-lg flex items-center gap-2.5 px-3.5 py-2 bg-[var(--accent-coral-soft)] text-xs font-semibold text-[var(--accent-coral)]"
            >
              <span>{uploadError}</span>
              <button type="button" onClick={onClearFeedback} aria-label="Dismiss error">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : uploadNotice ? (
            <div
              role="status"
              data-testid="pdf-upload-notice"
              className="ink-card rounded-lg flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-[var(--ink-primary)]"
            >
              <span>{uploadNotice}</span>
              <button type="button" onClick={onClearFeedback} aria-label="Dismiss notice">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : null}
        </div>
      )}

      {/* Empty Board State */}
      {!loading && cards.length === 0 ? (
        <div
          data-testid="doc-graph-empty"
          className="w-full h-full flex flex-col items-center justify-center px-6 text-center"
        >
          <div className="w-full max-w-md ink-card rounded-xl p-6 space-y-4">
            <div className="mx-auto w-12 h-12 rounded-xl bg-[var(--accent-blue-soft)] border-[1.5px] border-[var(--border-ink)] flex items-center justify-center">
              <FileText className="w-6 h-6 text-[var(--accent-blue)]" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl text-[var(--ink-primary)]">
                Your free-flowing study desk
              </h2>
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                Pin web readings, attach PDFs, drag cards wherever they make sense, and draw links between documents that explain each other.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setAddDocOpen(true)}
                className="ink-btn-primary h-9 px-4 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Web Doc</span>
              </button>
              <button
                type="button"
                onClick={onGoToMap}
                className="ink-btn h-9 px-4 rounded-lg text-xs font-bold"
              >
                Go to 3D Map
              </button>
            </div>
          </div>
        </div>
      ) : searchResult && kwLayout && searchResult.docMatches.length > 0 ? (
        /* KEYWORD SEARCH RESULTS GRAPH (across PDFs) */
        <svg
          data-testid="document-graph-svg"
          viewBox={`0 0 960 ${kwLayout.maxY}`}
          className={`w-full h-full ${selectedCard ? 'lg:pr-[380px]' : ''}`}
          role="img"
          aria-label={`Keyword matches for "${searchResult.keyword}"`}
        >
          <g transform={`scale(${zoom})`}>
            <text x="135" y="74" textAnchor="middle" fill="var(--ink-muted)" fontSize="13" fontWeight="700">
              Word
            </text>
            <text x="455" y="74" textAnchor="middle" fill="var(--ink-muted)" fontSize="13" fontWeight="700">
              Matching PDFs
            </text>
            <text x="795" y="74" textAnchor="middle" fill="var(--ink-muted)" fontSize="13" fontWeight="700">
              Pages
            </text>

            {kwLayout.docNodes.map((dn) => {
              const x1 = kwLayout.keywordNode.x + KW_NODE_W / 2;
              const y1 = kwLayout.keywordNode.y;
              const x2 = dn.x - KW_DOC_W / 2;
              const y2 = dn.y;
              const cx = (x1 + x2) / 2;
              return (
                <path
                  key={`kw->${dn.id}`}
                  d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke="var(--accent-blue)"
                  strokeWidth="2"
                  strokeDasharray="6 4"
                />
              );
            })}

            {kwLayout.pageNodes.map((pn) => {
              const docNode = kwLayout.docNodes.find((d) => d.id === pn.docId);
              if (!docNode) return null;
              const x1 = docNode.x + KW_DOC_W / 2;
              const y1 = docNode.y;
              const x2 = pn.x - KW_PAGE_W / 2;
              const y2 = pn.y;
              const cx = (x1 + x2) / 2;
              return (
                <path
                  key={`doc->${pn.id}`}
                  d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke="var(--accent-amber)"
                  strokeWidth="1.75"
                />
              );
            })}

            {/* Keyword Hub */}
            <g
              transform={`translate(${kwLayout.keywordNode.x - KW_NODE_W / 2}, ${
                kwLayout.keywordNode.y - 28
              })`}
            >
              <rect
                width={KW_NODE_W}
                height="56"
                rx="8"
                fill="var(--accent-blue-soft)"
                stroke="var(--border-ink)"
                strokeWidth="2"
              />
              <text x="12" y="24" fill="var(--ink-primary)" fontSize="13" fontWeight="700">
                “{kwLayout.keywordNode.keyword}”
              </text>
              <text x="12" y="42" fill="var(--accent-blue)" fontSize="12" fontFamily='"Patrick Hand", cursive, sans-serif'>
                {kwLayout.keywordNode.totalHits} hits · {kwLayout.keywordNode.totalMatchedPages}p
              </text>
            </g>

            {/* Matched PDFs */}
            {kwLayout.docNodes.map((dn) => (
              <g
                key={dn.id}
                role="button"
                tabIndex={0}
                transform={`translate(${dn.x - KW_DOC_W / 2}, ${dn.y - 28})`}
                onClick={() => {
                  setSelectedNodeId(`pdf:${dn.id}`);
                  setSelectedPageNumber(dn.match.pageMatches[0]?.pageNumber ?? 1);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedNodeId(`pdf:${dn.id}`);
                    setSelectedPageNumber(dn.match.pageMatches[0]?.pageNumber ?? 1);
                  }
                }}
                className="cursor-pointer focus:outline-none"
              >
                <rect
                  width={KW_DOC_W}
                  height="56"
                  rx="8"
                  fill="var(--bg-surface)"
                  stroke="var(--border-ink)"
                  strokeWidth={selectedNodeId === `pdf:${dn.id}` ? '2.5' : '1.5'}
                />
                <text x="12" y="23" fill="var(--ink-primary)" fontSize="13.5" fontWeight="700" fontFamily='"Patrick Hand", cursive, sans-serif'>
                  {dn.match.doc.fileName.length > 26
                    ? `${dn.match.doc.fileName.slice(0, 25)}…`
                    : dn.match.doc.fileName}
                </text>
                <text x="12" y="42" fill="var(--ink-secondary)" fontSize="12" fontFamily='"Patrick Hand", cursive, sans-serif'>
                  {dn.match.totalHits} hits · {dn.match.pageMatches.length}p
                </text>
              </g>
            ))}

            {/* Page Hit Nodes */}
            {kwLayout.pageNodes.map((pn) => (
              <g
                key={pn.id}
                role="button"
                tabIndex={0}
                transform={`translate(${pn.x - KW_PAGE_W / 2}, ${pn.y - 20})`}
                onClick={() => {
                  setSelectedNodeId(`pdf:${pn.docId}`);
                  setSelectedPageNumber(pn.pageMatch?.pageNumber ?? 1);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedNodeId(`pdf:${pn.docId}`);
                    setSelectedPageNumber(pn.pageMatch?.pageNumber ?? 1);
                  }
                }}
                className="cursor-pointer focus:outline-none"
              >
                <rect
                  width={KW_PAGE_W}
                  height="40"
                  rx="8"
                  fill="var(--accent-amber-soft)"
                  stroke="var(--border-ink)"
                  strokeWidth="1.5"
                />
                <text x="12" y="18" fill="var(--ink-primary)" fontSize="13" fontWeight="700" fontFamily='"Patrick Hand", cursive, sans-serif'>
                  {pn.label}
                </text>
                <text x="12" y="33" fill="var(--accent-amber)" fontSize="11.5" fontFamily='"Patrick Hand", cursive, sans-serif'>
                  {pn.sublabel}
                </text>
              </g>
            ))}
          </g>
        </svg>
      ) : (
        /* FREE-FLOWING DRAGGABLE DOCUMENT BOARD */
        <div
          data-testid="freeform-doc-board"
          onPointerDown={handleBoardPointerDown}
          onPointerMove={handleBoardPointerMove}
          onPointerUp={handleBoardPointerUp}
          onPointerLeave={handleBoardPointerUp}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('[data-doc-card="true"]')) return;
            if (!linkSourceId) {
              setSelectedNodeId(null);
              setSelectedPageNumber(null);
            }
          }}
          className={`w-full h-full relative ${panning ? 'cursor-grabbing' : 'cursor-grab'}`}
        >
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
              width: boardBounds.w,
              height: boardBounds.h,
            }}
            className="relative"
          >
            {/* Hand-Drawn SVG Layer for Student Doc-to-Doc Links */}
            <svg
              width={boardBounds.w}
              height={boardBounds.h}
              className="absolute inset-0 pointer-events-none overflow-visible"
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="doc-ink-arrow"
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="var(--accent-blue)" />
                </marker>
              </defs>

              {visibleLinks.map((link) => {
                const fromPos = positions[link.fromId];
                const toPos = positions[link.toId];
                if (!fromPos || !toPos) return null;
                const { d } = computeCardEdgePath(fromPos, toPos);
                const highlighted =
                  selectedNodeId === link.fromId || selectedNodeId === link.toId;

                return (
                  <path
                    key={link.id}
                    d={d}
                    fill="none"
                    stroke="var(--accent-blue)"
                    strokeWidth={highlighted ? 2.75 : 2}
                    strokeDasharray={highlighted ? undefined : '7 4'}
                    markerEnd="url(#doc-ink-arrow)"
                    opacity={selectedNodeId && !highlighted ? 0.35 : 0.92}
                  />
                );
              })}
            </svg>

            {/* Draggable Document Cards */}
            {cards.map((card) => {
              const pos = positions[card.nodeId] ?? { x: 80, y: 90 };
              const isSelected = selectedNodeId === card.nodeId;
              const isLinkSource = linkSourceId === card.nodeId;
              const linkCount = visibleLinks.filter(
                (l) => l.fromId === card.nodeId || l.toId === card.nodeId
              ).length;

              const accentClass =
                card.kind === 'pdf'
                  ? 'bg-[var(--accent-coral-soft)] text-[var(--accent-coral)]'
                  : card.kind === 'resource-link'
                    ? 'bg-[var(--accent-blue-soft)] text-[var(--accent-blue)]'
                    : 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]';

              return (
                <div
                  key={card.nodeId}
                  data-doc-card="true"
                  data-testid={`doc-card-${card.nodeId}`}
                  role="button"
                  tabIndex={0}
                  style={{
                    left: pos.x,
                    top: pos.y,
                    width: CARD_W,
                    minHeight: CARD_H,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (linkSourceId) return;
                    setDraggingCard({
                      nodeId: card.nodeId,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: pos.x,
                      origY: pos.y,
                      curX: pos.x,
                      curY: pos.y,
                      moved: false,
                    });
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCardClick(card);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleCardClick(card);
                    }
                  }}
                  className={`absolute rounded-xl p-3.5 transition-shadow cursor-pointer flex flex-col justify-between gap-2 bg-[var(--bg-surface)] border-[1.75px] ${
                    isLinkSource
                      ? 'border-[var(--accent-amber)] shadow-[var(--shadow-ink-lg)] ring-2 ring-[var(--accent-amber)]'
                      : isSelected
                        ? 'border-[var(--accent-blue)] shadow-[var(--shadow-ink-lg)]'
                        : 'border-[var(--border-ink)] shadow-[var(--shadow-ink-soft)] hover:shadow-[var(--shadow-ink)]'
                  }`}
                >
                  {/* Top Row: Kind label + topic */}
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span
                      className={`shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${accentClass}`}
                    >
                      {card.kind === 'pdf'
                        ? card.lastPageNumber && card.lastPageNumber > 1
                          ? `PDF · p.${card.lastPageNumber}`
                          : 'PDF'
                        : card.kind === 'board-doc'
                          ? 'Pinned Doc'
                          : 'Topic Link'}
                    </span>
                    {card.resourceName && (
                      <span className="text-[11px] font-semibold text-[var(--ink-muted)] truncate min-w-0">
                        {card.resourceName}
                      </span>
                    )}
                  </div>

                  {/* Prominent Clickable Title */}
                  <div className="text-sm font-bold text-[var(--ink-primary)] leading-snug line-clamp-2">
                    {card.title}
                  </div>

                  {/* Footer Meta */}
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)]">
                    <span className="font-mono truncate">{card.subtitle}</span>
                    {linkCount > 0 && (
                      <span className="inline-flex items-center gap-1 font-bold text-[var(--accent-blue)] shrink-0">
                        <Link2 className="w-3 h-3" aria-hidden="true" />
                        <span>{linkCount}</span>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Edge Label Chips rendered above cards so labels are never clipped */}
            {visibleLinks.map((link) => {
              if (!link.label) return null;
              const fromPos = positions[link.fromId];
              const toPos = positions[link.toId];
              if (!fromPos || !toPos) return null;
              const { midX, midY } = computeCardEdgePath(fromPos, toPos);
              const highlighted =
                selectedNodeId === link.fromId || selectedNodeId === link.toId;

              return (
                <div
                  key={`label-${link.id}`}
                  style={{
                    left: midX,
                    top: midY,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className={`absolute z-20 pointer-events-none px-2.5 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-ink)] shadow-[var(--shadow-ink-soft)] text-[11px] font-bold text-[var(--ink-primary)] whitespace-nowrap transition-opacity ${
                    selectedNodeId && !highlighted ? 'opacity-40' : 'opacity-100'
                  }`}
                >
                  {link.label}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Reading PDFs Notice */}
      {textsLoading && keyword.trim() && (
        <div
          role="status"
          className="absolute top-14 left-1/2 -translate-x-1/2 ink-card rounded-lg px-3.5 py-1.5 text-xs font-semibold text-[var(--ink-secondary)]"
        >
          Reading the text of your PDFs…
        </div>
      )}

      {/* Zero-Match Feedback for Keyword */}
      {!textsLoading && searchResult && searchResult.docMatches.length === 0 && (
        <div
          data-testid="doc-keyword-no-matches"
          className="absolute inset-0 flex items-center justify-center pointer-events-none px-6"
        >
          <div className="pointer-events-auto ink-card rounded-xl px-5 py-4 text-center space-y-2">
            <p className="text-xs font-semibold text-[var(--ink-secondary)]">
              No matches for <strong className="text-[var(--ink-primary)]">“{searchResult.keyword}”</strong> across {documents.length} PDF{documents.length === 1 ? '' : 's'}.
            </p>
            <button
              type="button"
              onClick={() => setKeyword('')}
              className="ink-link text-xs font-bold text-[var(--accent-blue)]"
            >
              Back to free-flowing board
            </button>
          </div>
        </div>
      )}

      {/* Bottom-Center PDF Keyword Search */}
      {documents.length > 0 && (
        <div
          className={`absolute ${dockBottomClass} left-1/2 -translate-x-1/2 z-20 w-[400px] max-w-[calc(100vw-32px)]`}
        >
          <div className="ink-card rounded-xl flex items-center gap-2 h-10 px-3">
            <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
            <input
              ref={resolvedSearchRef}
              type="text"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value);
                setSelectedPageNumber(null);
                if (uploadNotice) onClearFeedback();
              }}
              placeholder={`Search a word inside ${documents.length} PDF${documents.length === 1 ? '' : 's'} (${totalPagesIndexed}p)…`}
              aria-label="Search one word across all your PDFs"
              className="flex-1 bg-transparent text-xs font-medium text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none min-w-0"
            />
            {keyword ? (
              <button
                type="button"
                onClick={() => {
                  setKeyword('');
                  resolvedSearchRef.current?.focus();
                }}
                aria-label="Clear search"
                className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <kbd className="font-mono text-[11px] text-[var(--ink-muted)]">/</kbd>
            )}
          </div>
        </div>
      )}

      {/* Bottom-Right Zoom Controls */}
      {cards.length > 0 && (
        <div
          className={`hidden sm:flex items-center gap-1 absolute ${dockBottomClass} right-4 z-20 p-1 ink-card rounded-lg`}
        >
          <button
            type="button"
            onClick={() => handleZoomStep(-0.15)}
            aria-label="Zoom out board"
            className="h-7 w-7 inline-flex items-center justify-center rounded text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-10 text-center font-mono tabular-nums text-[11px] font-bold text-[var(--ink-primary)]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => handleZoomStep(0.15)}
            aria-label="Zoom in board"
            className="h-7 w-7 inline-flex items-center justify-center rounded text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetView}
            className="inline-flex items-center gap-1 h-7 px-2 text-xs font-bold text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)] rounded"
          >
            <Maximize2 className="w-3 h-3" aria-hidden="true" />
            <span>Fit</span>
          </button>
        </div>
      )}

      {/* Contextual Right Drawer for Selected Document Card */}
      {selectedCard && (
        <aside
          data-testid="doc-context-drawer"
          aria-label="Document details and connections"
          className="absolute top-3 right-3 sm:right-4 max-h-[calc(100%-86px)] z-30 w-[360px] max-w-[calc(100vw-24px)] ink-card rounded-xl flex flex-col overflow-hidden"
        >
          <div className="flex flex-col overflow-y-auto p-4 space-y-4">
            {/* Header */}
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[var(--ink-muted)]">
                  {selectedCard.resourceName ?? 'Standalone document'} · {selectedCard.subtitle}
                </div>
                <h2 className="text-base font-bold text-[var(--ink-primary)] mt-0.5 break-words leading-snug">
                  {selectedCard.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedNodeId(null);
                  setSelectedPageNumber(null);
                }}
                aria-label="Close document details"
                className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedCard.boardDoc?.note && (
              <p className="text-xs text-[var(--ink-secondary)] bg-[var(--bg-surface-soft)] rounded-lg px-3 py-2 border border-[var(--border-subtle)]">
                {selectedCard.boardDoc.note}
              </p>
            )}

            {/* Primary Open / Link / Delete Actions */}
            <div className="flex flex-wrap items-center gap-2">
              {selectedCard.pdf ? (
                <button
                  type="button"
                  onClick={() =>
                    onOpenViewer({
                      doc: selectedCard.pdf!,
                      pageNumber:
                        selectedPageNumber ??
                        selectedDocMatch?.pageMatches[0]?.pageNumber ??
                        selectedCard.pdf!.lastPageNumber ??
                        1,
                      keyword: searchResult?.keyword,
                      matchedPages: selectedDocMatch?.pageMatches,
                      resourceId: selectedCard.resourceId ?? undefined,
                    })
                  }
                  className="ink-btn-primary h-9 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {selectedPageNumber
                      ? `Open Page ${selectedPageNumber}`
                      : selectedCard.pdf.lastPageNumber && selectedCard.pdf.lastPageNumber > 1
                        ? `Continue Page ${selectedCard.pdf.lastPageNumber}`
                        : 'Open PDF'}
                  </span>
                </button>
              ) : selectedCard.url ? (
                <a
                  href={selectedCard.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ink-btn-primary h-9 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open Document</span>
                </a>
              ) : null}

              {cards.length >= 2 && (
                <button
                  type="button"
                  onClick={() => {
                    setLinkSourceId(selectedCard.nodeId);
                    setPendingLinkTargetId(null);
                  }}
                  className="ink-btn h-9 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Link2 className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
                  <span>Link to doc</span>
                </button>
              )}

              {(selectedCard.pdf || selectedCard.boardDoc) && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedCard.pdf) {
                      void onRemoveDocument(selectedCard.pdf.id);
                    } else if (selectedCard.boardDoc) {
                      onRemoveBoardDoc(selectedCard.boardDoc.id);
                    }
                    setSelectedNodeId(null);
                  }}
                  aria-label="Remove document"
                  className="ml-auto h-9 px-2.5 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--accent-coral)] inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              )}
            </div>

            {/* Reassign PDF to another Resource note */}
            {selectedCard.pdf && onReassignPdf && allResourceOptions.length > 1 && (() => {
              const choices = allResourceOptions.filter(
                (opt) => opt.resourceId !== selectedCard.pdf?.resourceId
              );
              if (choices.length === 0) return null;
              const activeVal =
                choices.some((c) => c.resourceId === reassignTargetId)
                  ? reassignTargetId
                  : choices[0].resourceId;
              return (
                <div className="p-2.5 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink-secondary)]">
                    <FolderInput className="w-3.5 h-3.5 text-[var(--accent-amber)]" aria-hidden="true" />
                    <span>Move PDF to another Resource note</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      data-testid="doc-board-reassign-select"
                      value={activeVal}
                      onChange={(e) => setReassignTargetId(e.target.value)}
                      className="flex-1 min-w-0 h-8 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-ink)] text-xs font-bold text-[var(--ink-primary)]"
                    >
                      {choices.map((opt) => (
                        <option key={opt.resourceId} value={opt.resourceId}>
                          {opt.breadcrumb}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      data-testid="doc-board-reassign-btn"
                      onClick={() => {
                        const chosen = choices.find((c) => c.resourceId === activeVal);
                        if (!chosen || !selectedCard.pdf) return;
                        onReassignPdf(selectedCard.pdf.id, {
                          resourceId: chosen.resourceId,
                          resourceName: chosen.resourceName,
                          tabId: chosen.tabId,
                        });
                      }}
                      className="ink-btn h-8 px-2.5 rounded-md text-xs font-bold shrink-0"
                    >
                      Move
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Connected Docs Section */}
            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-[var(--ink-primary)]">
                  Linked documents ({selectedConnections.length})
                </h3>
              </div>

              {selectedConnections.length === 0 ? (
                <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                  Not linked to another document yet. Click <strong>Link to doc</strong> and then pick any other card on the board.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {selectedConnections.map(({ link, isOutgoing, otherCard }) => (
                    <div
                      key={link.id}
                      className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)]"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedNodeId(otherCard.nodeId)}
                        className="min-w-0 flex-1 text-left group"
                      >
                        <div className="text-xs font-bold text-[var(--ink-primary)] group-hover:text-[var(--accent-blue)] truncate">
                          {isOutgoing ? '→ ' : '← '}
                          {otherCard.title}
                        </div>
                        {link.label && (
                          <div className="text-[11px] text-[var(--ink-secondary)] truncate">
                            {link.label}
                          </div>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveDocLink(link.id)}
                        aria-label={`Unlink ${otherCard.title}`}
                        className="p-1 text-[var(--ink-muted)] hover:text-[var(--accent-coral)] shrink-0"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Keyword Page Previews (when searching inside PDFs) */}
            {selectedDocMatch && selectedCard.pdf && (
              <div className="space-y-2.5 pt-3 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between text-xs text-[var(--ink-secondary)]">
                  <span>
                    Matches for <strong className="text-[var(--ink-primary)]">“{searchResult?.keyword}”</strong>
                  </span>
                  <span className="font-mono text-[11px] font-semibold">
                    {selectedDocMatch.totalHits} hits
                  </span>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {selectedDocMatch.pageMatches.map((pm) => (
                    <div key={pm.pageNumber} className="py-2 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-[var(--ink-primary)]">
                          Page {pm.pageNumber} · {pm.hitCount} {pm.hitCount === 1 ? 'hit' : 'hits'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenViewer({
                              doc: selectedCard.pdf!,
                              pageNumber: pm.pageNumber,
                              keyword: searchResult?.keyword,
                              matchedPages: selectedDocMatch.pageMatches,
                              resourceId: selectedCard.resourceId ?? undefined,
                            })
                          }
                          className="ink-link text-xs font-bold text-[var(--accent-blue)]"
                        >
                          Open Page
                        </button>
                      </div>
                      <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                        {pm.segments.map((seg, i) =>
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
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};
