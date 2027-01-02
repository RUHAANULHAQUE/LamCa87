import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  FileText,
  FolderInput,
  Loader2,
  Maximize2,
  Search,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  PageKeywordMatch,
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  SkillNodeRecord,
  SubjectNodeRecord,
} from '../types/lamca';
import {
  buildKeywordGraphLayout,
  formatFileSize,
  searchResourceDocuments,
} from '../lib/documentSearch';
import { joinTopicPath } from '../lib/masteryEngine';

export interface PdfSearchOpenViewerPayload {
  doc: ResourcePdfIndexRecord;
  pageNumber: number;
  keyword?: string;
  matchedPages?: PageKeywordMatch[];
  resourceId?: string;
}

export interface PdfReassignTargetOption {
  resourceId: string;
  resourceName: string;
  tabId: string;
  breadcrumb: string;
}

interface PdfSearchViewProps {
  tabId: string;
  skills: SkillNodeRecord[];
  subjects: SubjectNodeRecord[];
  resources: ResourceNodeRecord[];
  documents: ResourcePdfIndexRecord[];
  textsLoading: boolean;
  uploading: boolean;
  uploadError: string | null;
  uploadNotice: string | null;
  allResourceOptions?: PdfReassignTargetOption[];
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onUploadPdf: (resource: string, file: File, resourceId?: string) => Promise<void>;
  onRemoveDocument: (docId: string) => Promise<void>;
  onReassignPdf?: (
    docId: string,
    target: { resourceId: string; resourceName: string; tabId?: string }
  ) => void;
  onOpenViewer: (payload: PdfSearchOpenViewerPayload) => void;
  onClearFeedback: () => void;
  onNeedTexts: () => void;
  onGoToMap: () => void;
}

const KW_NODE_W = 190;
const KW_DOC_W = 240;
const KW_PAGE_W = 148;

export const PdfSearchView: React.FC<PdfSearchViewProps> = ({
  tabId,
  skills,
  subjects,
  resources,
  documents,
  textsLoading,
  uploading,
  uploadError,
  uploadNotice,
  allResourceOptions = [],
  searchInputRef,
  onUploadPdf,
  onRemoveDocument,
  onReassignPdf,
  onOpenViewer,
  onClearFeedback,
  onNeedTexts,
  onGoToMap,
}) => {
  const [keyword, setKeyword] = useState('');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedPageNumber, setSelectedPageNumber] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [uploadTargetResourceId, setUploadTargetResourceId] = useState<string>('');
  const [reassignTargetId, setReassignTargetId] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fallbackSearchRef = useRef<HTMLInputElement | null>(null);
  const resolvedSearchRef = searchInputRef ?? fallbackSearchRef;

  const tabResources = useMemo(
    () =>
      resources
        .filter((r) => r.tabId === tabId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [resources, tabId]
  );

  const skillById = useMemo(() => new Map(skills.map((s) => [s.id, s])), [skills]);
  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const resourceById = useMemo(() => new Map(tabResources.map((r) => [r.id, r])), [tabResources]);

  const resourceBreadcrumb = (res: ResourceNodeRecord | undefined, fallbackName: string): string => {
    if (!res) return fallbackName || 'General';
    const sk = skillById.get(res.skillId)?.name;
    const sub = res.subjectId ? subjectById.get(res.subjectId)?.name : null;
    return joinTopicPath(sk, sub, res.name) || res.name;
  };

  useEffect(() => {
    if (tabResources.length === 0) {
      setUploadTargetResourceId('');
    } else if (!tabResources.some((r) => r.id === uploadTargetResourceId)) {
      setUploadTargetResourceId(tabResources[0].id);
    }
  }, [tabResources, uploadTargetResourceId]);

  useEffect(() => {
    if (keyword.trim().length > 0 && documents.length > 0) {
      onNeedTexts();
    }
  }, [keyword, documents.length, onNeedTexts]);

  useEffect(() => {
    if (selectedDocId && !documents.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(null);
      setSelectedPageNumber(null);
    }
  }, [documents, selectedDocId]);

  const searchResult = useMemo(
    () => (keyword.trim() ? searchResourceDocuments(documents, keyword) : null),
    [documents, keyword]
  );

  const kwLayout = useMemo(
    () => (searchResult && searchResult.docMatches.length > 0 ? buildKeywordGraphLayout(searchResult) : null),
    [searchResult]
  );

  const selectedDoc = useMemo(
    () => (selectedDocId ? documents.find((d) => d.id === selectedDocId) ?? null : null),
    [documents, selectedDocId]
  );

  const selectedDocMatch = useMemo(() => {
    if (!selectedDoc || !searchResult) return null;
    return searchResult.docMatches.find((m) => m.doc.id === selectedDoc.id) ?? null;
  }, [selectedDoc, searchResult]);

  useEffect(() => {
    if (searchResult && searchResult.docMatches.length > 0) {
      const stillMatches = selectedDocId
        ? searchResult.docMatches.some((m) => m.doc.id === selectedDocId)
        : false;
      if (!stillMatches) {
        const firstMatch = searchResult.docMatches[0];
        setSelectedDocId(firstMatch.doc.id);
        setSelectedPageNumber(firstMatch.pageMatches[0]?.pageNumber ?? 1);
      }
    }
  }, [searchResult, selectedDocId]);

  const totalPagesIndexed = useMemo(
    () => documents.reduce((sum, d) => sum + Math.max(0, d.pageCount), 0),
    [documents]
  );

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const targetRes = resourceById.get(uploadTargetResourceId) ?? tabResources[0];
    await onUploadPdf(targetRes?.name ?? 'General', file, targetRes?.id);
  };

  const handleZoomStep = (delta: number) => {
    setZoom((z) => Math.max(0.65, Math.min(1.6, Number((z + delta).toFixed(2)))));
  };

  const resolvePdfResource = (doc: ResourcePdfIndexRecord): ResourceNodeRecord | undefined => {
    if (doc.resourceId) return resourceById.get(doc.resourceId);
    const lower = doc.resource.trim().toLowerCase();
    return tabResources.find((r) => r.name.trim().toLowerCase() === lower);
  };

  const sortedDocuments = useMemo(
    () =>
      [...documents].sort(
        (a, b) => a.resource.localeCompare(b.resource) || a.fileName.localeCompare(b.fileName)
      ),
    [documents]
  );

  const selectedResource = selectedDoc ? resolvePdfResource(selectedDoc) : undefined;

  return (
    <div
      data-testid="pdf-search-view"
      className="relative flex-1 min-w-0 h-full paper-grid-bg flex flex-col overflow-hidden"
    >
      {/* Top Search & Attach Bar */}
      <header className="shrink-0 px-4 sm:px-6 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 z-20">
        <div className="flex items-center gap-3 flex-1 min-w-[240px] max-w-2xl">
          <div className="flex items-center gap-2 shrink-0">
            <FileText className="w-4 h-4 text-[var(--accent-blue)]" aria-hidden="true" />
            <h1 className="font-display text-2xl leading-none text-[var(--ink-primary)]">
              PDF Search
            </h1>
          </div>

          <div className="flex-1 min-w-0 flex items-center gap-2 h-9 px-3 rounded-lg bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] focus-within:border-[var(--accent-blue)]">
            <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
            <input
              ref={resolvedSearchRef}
              data-testid="pdf-search-input"
              type="text"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value);
                setSelectedPageNumber(null);
                if (uploadNotice || uploadError) onClearFeedback();
              }}
              placeholder={
                documents.length > 0
                  ? `Search a keyword across ${documents.length} PDF${documents.length === 1 ? '' : 's'} (${totalPagesIndexed}p)…`
                  : 'Attach a PDF first to search every page…'
              }
              aria-label="Search a keyword across all attached PDFs"
              className="flex-1 min-w-0 bg-transparent text-xs font-medium text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            {keyword ? (
              <button
                type="button"
                onClick={() => {
                  setKeyword('');
                  setSelectedPageNumber(null);
                  resolvedSearchRef.current?.focus();
                }}
                aria-label="Clear PDF keyword search"
                className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <kbd className="font-mono text-[11px] text-[var(--ink-muted)]">/</kbd>
            )}
          </div>
        </div>

        {/* Attach PDF Control */}
        <div className="flex items-center gap-2 shrink-0">
          {tabResources.length > 0 && (
            <select
              aria-label="Resource for attached PDF"
              value={uploadTargetResourceId}
              onChange={(e) => setUploadTargetResourceId(e.target.value)}
              className="hidden md:block h-9 max-w-[200px] px-2.5 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--ink-primary)] truncate"
            >
              {tabResources.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => void handleFileSelected(e)}
          />
          <button
            type="button"
            data-testid="pdf-search-upload-btn"
            disabled={uploading || tabResources.length === 0}
            onClick={() => fileInputRef.current?.click()}
            title={
              tabResources.length === 0
                ? 'Add a Resource on the 3D Map first to attach a PDF'
                : 'Attach a PDF to the selected Resource'
            }
            className="ink-btn-primary h-9 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45"
          >
            {uploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{uploading ? 'Indexing PDF…' : 'Attach PDF'}</span>
          </button>
        </div>
      </header>

      {/* Feedback banners */}
      {(uploadError || uploadNotice) && (
        <div className="shrink-0 px-4 sm:px-6 pt-2.5">
          {uploadError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold text-[var(--accent-coral)] bg-[var(--accent-coral-soft)] border border-[var(--border-ink)]"
            >
              <span className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{uploadError}</span>
              </span>
              <button
                type="button"
                onClick={onClearFeedback}
                aria-label="Dismiss error"
                className="p-0.5 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {uploadNotice && !uploadError && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold text-[var(--accent-sage)] bg-[var(--accent-sage-soft)] border border-[var(--border-ink)]"
            >
              <span className="truncate">{uploadNotice}</span>
              <button
                type="button"
                onClick={onClearFeedback}
                aria-label="Dismiss notice"
                className="p-0.5 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Content Area: Split Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Primary Canvas / Library */}
        <div className="flex-1 min-w-0 h-full overflow-auto relative">
          {documents.length === 0 ? (
            /* Empty PDF Library State */
            <div className="h-full w-full flex items-center justify-center p-6">
              <div className="w-full max-w-md ink-card rounded-xl p-6 text-center space-y-4 bg-[var(--bg-surface)]">
                <div className="mx-auto w-12 h-12 rounded-xl bg-[var(--accent-blue-soft)] border-[1.5px] border-[var(--border-ink)] flex items-center justify-center">
                  <FileText className="w-6 h-6 text-[var(--accent-blue)]" aria-hidden="true" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl text-[var(--ink-primary)]">
                    Search inside all your study PDFs
                  </h2>
                  <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                    Attach PDFs to any Resource on this map to index every page locally. Type any
                    keyword above to map every matching PDF and exact page number.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  {tabResources.length > 0 ? (
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="ink-btn-primary h-9 px-4 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Attach your first PDF</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={onGoToMap}
                    className="ink-btn h-9 px-4 rounded-lg text-xs font-bold"
                  >
                    Back to 3D Map
                  </button>
                </div>
              </div>
            </div>
          ) : textsLoading && keyword.trim() ? (
            <div className="h-full w-full flex items-center justify-center p-6">
              <div
                role="status"
                className="ink-card rounded-xl px-5 py-3.5 flex items-center gap-2.5 text-xs font-semibold text-[var(--ink-secondary)] bg-[var(--bg-surface)]"
              >
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-blue)]" aria-hidden="true" />
                <span>Reading the text of your PDFs…</span>
              </div>
            </div>
          ) : searchResult && searchResult.docMatches.length === 0 ? (
            /* Zero-match state */
            <div
              data-testid="pdf-keyword-no-matches"
              className="h-full w-full flex items-center justify-center p-6"
            >
              <div className="ink-card rounded-xl px-6 py-5 text-center space-y-2.5 max-w-sm bg-[var(--bg-surface)]">
                <p className="text-xs font-semibold text-[var(--ink-secondary)] leading-relaxed">
                  No matches for{' '}
                  <strong className="text-[var(--ink-primary)]">“{searchResult.keyword}”</strong>{' '}
                  across {documents.length} PDF{documents.length === 1 ? '' : 's'}.
                </p>
                <button
                  type="button"
                  onClick={() => setKeyword('')}
                  className="ink-link text-xs font-bold text-[var(--accent-blue)]"
                >
                  Show all attached PDFs
                </button>
              </div>
            </div>
          ) : searchResult && kwLayout ? (
            /* 3-Column SVG Match Graph (Keyword -> Matching PDFs -> Matched Pages) */
            <div className="relative w-full h-full min-h-[420px] flex flex-col">
              <div className="shrink-0 px-5 py-2 flex items-center justify-between gap-2 text-xs text-[var(--ink-secondary)]">
                <span>
                  <strong className="font-mono tabular-nums text-[var(--ink-primary)]">
                    {searchResult.totalHits}
                  </strong>{' '}
                  {searchResult.totalHits === 1 ? 'hit' : 'hits'} on{' '}
                  <strong className="font-mono tabular-nums text-[var(--ink-primary)]">
                    {searchResult.totalMatchedPages}
                  </strong>{' '}
                  {searchResult.totalMatchedPages === 1 ? 'page' : 'pages'} across{' '}
                  <strong className="font-mono tabular-nums text-[var(--ink-primary)]">
                    {searchResult.docMatches.length}
                  </strong>{' '}
                  {searchResult.docMatches.length === 1 ? 'PDF' : 'PDFs'}
                </span>
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => handleZoomStep(-0.15)}
                    aria-label="Zoom out match graph"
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
                    aria-label="Zoom in match graph"
                    className="h-7 w-7 inline-flex items-center justify-center rounded text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)]"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="inline-flex items-center gap-1 h-7 px-2 text-xs font-bold text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)] rounded"
                  >
                    <Maximize2 className="w-3 h-3" aria-hidden="true" />
                    <span>Fit</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-auto px-3 pb-4">
                <svg
                  data-testid="pdf-match-graph-svg"
                  viewBox={`0 0 960 ${kwLayout.maxY}`}
                  style={{
                    width: `${Math.round(100 * zoom)}%`,
                    minWidth: '720px',
                    height: 'auto',
                  }}
                  className="mx-auto block"
                  role="img"
                  aria-label={`Keyword match graph for "${searchResult.keyword}"`}
                >
                  <text
                    x="135"
                    y="62"
                    textAnchor="middle"
                    fill="var(--ink-muted)"
                    fontSize="13"
                    fontWeight="700"
                  >
                    Keyword
                  </text>
                  <text
                    x="455"
                    y="62"
                    textAnchor="middle"
                    fill="var(--ink-muted)"
                    fontSize="13"
                    fontWeight="700"
                  >
                    Matching PDFs
                  </text>
                  <text
                    x="795"
                    y="62"
                    textAnchor="middle"
                    fill="var(--ink-muted)"
                    fontSize="13"
                    fontWeight="700"
                  >
                    Matched Pages
                  </text>

                  {/* Connectors: Keyword -> Matched PDFs */}
                  {kwLayout.docNodes.map((dn) => {
                    const x1 = kwLayout.keywordNode.x + KW_NODE_W / 2;
                    const y1 = kwLayout.keywordNode.y;
                    const x2 = dn.x - KW_DOC_W / 2;
                    const y2 = dn.y;
                    const cx = (x1 + x2) / 2;
                    const isSelected = selectedDocId === dn.id;
                    return (
                      <path
                        key={`kw->${dn.id}`}
                        d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke="var(--accent-blue)"
                        strokeWidth={isSelected ? '2.75' : '2'}
                        strokeDasharray={isSelected ? undefined : '6 4'}
                      />
                    );
                  })}

                  {/* Connectors: Matched PDFs -> Matched Pages */}
                  {kwLayout.pageNodes.map((pn) => {
                    const docNode = kwLayout.docNodes.find((d) => d.id === pn.docId);
                    if (!docNode) return null;
                    const x1 = docNode.x + KW_DOC_W / 2;
                    const y1 = docNode.y;
                    const x2 = pn.x - KW_PAGE_W / 2;
                    const y2 = pn.y;
                    const cx = (x1 + x2) / 2;
                    const isSelected =
                      selectedDocId === pn.docId &&
                      selectedPageNumber === pn.pageMatch?.pageNumber;
                    return (
                      <path
                        key={`doc->${pn.id}`}
                        d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke="var(--accent-amber)"
                        strokeWidth={isSelected ? '2.5' : '1.75'}
                      />
                    );
                  })}

                  {/* Column 1: Keyword Hub */}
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
                    <text
                      x="12"
                      y="24"
                      fill="var(--ink-primary)"
                      fontSize="13.5"
                      fontWeight="700"
                    >
                      “
                      {kwLayout.keywordNode.keyword.length > 18
                        ? `${kwLayout.keywordNode.keyword.slice(0, 17)}…`
                        : kwLayout.keywordNode.keyword}
                      ”
                    </text>
                    <text
                      x="12"
                      y="42"
                      fill="var(--accent-blue)"
                      fontSize="12"
                      fontFamily='"Patrick Hand", cursive, sans-serif'
                    >
                      {kwLayout.keywordNode.totalHits} hits · {kwLayout.keywordNode.totalMatchedPages}p
                    </text>
                  </g>

                  {/* Column 2: Matched PDFs */}
                  {kwLayout.docNodes.map((dn) => {
                    const isSelected = selectedDocId === dn.id;
                    return (
                      <g
                        key={dn.id}
                        role="button"
                        tabIndex={0}
                        transform={`translate(${dn.x - KW_DOC_W / 2}, ${dn.y - 28})`}
                        onClick={() => {
                          setSelectedDocId(dn.id);
                          setSelectedPageNumber(dn.match.pageMatches[0]?.pageNumber ?? 1);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedDocId(dn.id);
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
                          stroke={isSelected ? 'var(--accent-blue)' : 'var(--border-ink)'}
                          strokeWidth={isSelected ? '2.5' : '1.5'}
                        />
                        <text
                          x="12"
                          y="23"
                          fill="var(--ink-primary)"
                          fontSize="13.5"
                          fontWeight="700"
                          fontFamily='"Patrick Hand", cursive, sans-serif'
                        >
                          {dn.match.doc.fileName.length > 26
                            ? `${dn.match.doc.fileName.slice(0, 25)}…`
                            : dn.match.doc.fileName}
                        </text>
                        <text
                          x="12"
                          y="42"
                          fill="var(--ink-secondary)"
                          fontSize="12"
                          fontFamily='"Patrick Hand", cursive, sans-serif'
                        >
                          {dn.match.totalHits} hits · {dn.match.pageMatches.length}p
                        </text>
                      </g>
                    );
                  })}

                  {/* Column 3: Matched Pages */}
                  {kwLayout.pageNodes.map((pn) => {
                    const isSelected =
                      selectedDocId === pn.docId &&
                      selectedPageNumber === pn.pageMatch?.pageNumber;
                    return (
                      <g
                        key={pn.id}
                        role="button"
                        tabIndex={0}
                        transform={`translate(${pn.x - KW_PAGE_W / 2}, ${pn.y - 20})`}
                        onClick={() => {
                          setSelectedDocId(pn.docId);
                          setSelectedPageNumber(pn.pageMatch?.pageNumber ?? 1);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedDocId(pn.docId);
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
                          stroke={isSelected ? 'var(--accent-blue)' : 'var(--border-ink)'}
                          strokeWidth={isSelected ? '2.25' : '1.5'}
                        />
                        <text
                          x="12"
                          y="18"
                          fill="var(--ink-primary)"
                          fontSize="13"
                          fontWeight="700"
                          fontFamily='"Patrick Hand", cursive, sans-serif'
                        >
                          {pn.label}
                        </text>
                        <text
                          x="12"
                          y="33"
                          fill="var(--accent-amber)"
                          fontSize="11.5"
                          fontFamily='"Patrick Hand", cursive, sans-serif'
                        >
                          {pn.sublabel}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          ) : (
            /* Empty-Query State: Clean Browseable PDF Library */
            <div className="p-5 sm:p-6 max-w-5xl mx-auto space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="font-display text-2xl leading-none text-[var(--ink-primary)]">
                    Attached PDFs ({documents.length})
                  </h2>
                  <p className="text-xs text-[var(--ink-secondary)] mt-1">
                    {totalPagesIndexed.toLocaleString()} indexed{' '}
                    {totalPagesIndexed === 1 ? 'page' : 'pages'} ready for instant keyword search.
                    Type a word above to open the 3-column match graph.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {sortedDocuments.map((doc) => {
                  const res = resolvePdfResource(doc);
                  const isSelected = selectedDocId === doc.id;
                  return (
                    <div
                      key={doc.id}
                      data-testid={`pdf-library-card-${doc.id}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedDocId(doc.id);
                        setSelectedPageNumber(doc.lastPageNumber ?? 1);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedDocId(doc.id);
                          setSelectedPageNumber(doc.lastPageNumber ?? 1);
                        }
                      }}
                      className={`p-3.5 rounded-xl bg-[var(--bg-surface)] border-[1.5px] transition-colors cursor-pointer flex flex-col justify-between gap-2.5 ${
                        isSelected
                          ? 'border-[var(--accent-blue)] ring-2 ring-[var(--accent-blue-soft)]'
                          : 'border-[var(--border-ink)] hover:bg-[var(--bg-surface-hover)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-[var(--ink-muted)] truncate">
                            {resourceBreadcrumb(res, doc.resource)}
                          </div>
                          <div className="text-sm font-bold text-[var(--ink-primary)] mt-0.5 break-words leading-snug">
                            {doc.fileName}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono tabular-nums text-[11px] font-bold text-[var(--ink-secondary)]">
                          {doc.pageCount}p
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--ink-secondary)]">
                        <span className="font-mono tabular-nums">
                          {formatFileSize(doc.sizeBytes)}
                          {doc.lastPageNumber && doc.lastPageNumber > 1
                            ? ` · p.${doc.lastPageNumber}`
                            : ''}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenViewer({
                              doc,
                              pageNumber: doc.lastPageNumber ?? 1,
                              resourceId: res?.id ?? doc.resourceId,
                            });
                          }}
                          className="ink-link inline-flex items-center gap-1 text-xs font-bold text-[var(--accent-blue)]"
                        >
                          <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {doc.lastPageNumber && doc.lastPageNumber > 1
                              ? `Resume p.${doc.lastPageNumber}`
                              : 'Open Reader'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Snippet & PDF Inspector Drawer */}
        {selectedDoc && (
          <aside
            data-testid="pdf-search-inspector"
            aria-label="Selected PDF details and matches"
            className="w-full sm:w-[370px] shrink-0 h-full bg-[var(--bg-surface)] border-l-[1.5px] border-[var(--border-ink)] flex flex-col overflow-hidden z-20"
          >
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Header */}
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-[var(--ink-muted)] truncate">
                    {resourceBreadcrumb(selectedResource, selectedDoc.resource)}
                  </div>
                  <h2 className="text-base font-bold text-[var(--ink-primary)] mt-0.5 break-words leading-snug">
                    {selectedDoc.fileName}
                  </h2>
                  <div className="text-[11px] font-mono tabular-nums text-[var(--ink-secondary)] mt-1">
                    {selectedDoc.pageCount} pages · {formatFileSize(selectedDoc.sizeBytes)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDocId(null);
                    setSelectedPageNumber(null);
                  }}
                  aria-label="Close PDF inspector"
                  className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Primary Open / Remove Actions */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="pdf-inspector-open-btn"
                  onClick={() =>
                    onOpenViewer({
                      doc: selectedDoc,
                      pageNumber:
                        selectedPageNumber ??
                        selectedDocMatch?.pageMatches[0]?.pageNumber ??
                        selectedDoc.lastPageNumber ??
                        1,
                      keyword: searchResult?.keyword,
                      matchedPages: selectedDocMatch?.pageMatches,
                      resourceId: selectedResource?.id ?? selectedDoc.resourceId,
                    })
                  }
                  className="ink-btn-primary h-9 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {selectedPageNumber
                      ? `Open Page ${selectedPageNumber}`
                      : selectedDoc.lastPageNumber && selectedDoc.lastPageNumber > 1
                        ? `Continue Page ${selectedDoc.lastPageNumber}`
                        : 'Open in Reader'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const id = selectedDoc.id;
                    setSelectedDocId(null);
                    setSelectedPageNumber(null);
                    void onRemoveDocument(id);
                  }}
                  aria-label="Remove PDF"
                  className="ml-auto h-9 px-2.5 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--accent-coral)] inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </div>

              {/* Reassign PDF to another Resource */}
              {onReassignPdf &&
                allResourceOptions.length > 1 &&
                (() => {
                  const choices = allResourceOptions.filter(
                    (opt) => opt.resourceId !== selectedDoc.resourceId
                  );
                  if (choices.length === 0) return null;
                  const activeVal = choices.some((c) => c.resourceId === reassignTargetId)
                    ? reassignTargetId
                    : choices[0].resourceId;
                  return (
                    <div className="p-2.5 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink-secondary)]">
                        <FolderInput
                          className="w-3.5 h-3.5 text-[var(--accent-amber)]"
                          aria-hidden="true"
                        />
                        <span>Move PDF to another Resource</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <select
                          data-testid="pdf-search-reassign-select"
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
                          data-testid="pdf-search-reassign-btn"
                          onClick={() => {
                            const chosen = choices.find((c) => c.resourceId === activeVal);
                            if (!chosen) return;
                            onReassignPdf(selectedDoc.id, {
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

              {/* Highlighted Keyword Match Excerpts */}
              {selectedDocMatch && (
                <div className="space-y-2.5 pt-3 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between text-xs text-[var(--ink-secondary)]">
                    <span>
                      Matches for{' '}
                      <strong className="text-[var(--ink-primary)]">
                        “{searchResult?.keyword}”
                      </strong>
                    </span>
                    <span className="font-mono tabular-nums text-[11px] font-semibold">
                      {selectedDocMatch.totalHits}{' '}
                      {selectedDocMatch.totalHits === 1 ? 'hit' : 'hits'}
                    </span>
                  </div>
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {selectedDocMatch.pageMatches.map((pm) => {
                      const isCurrentPage = selectedPageNumber === pm.pageNumber;
                      return (
                        <div
                          key={pm.pageNumber}
                          className={`py-2.5 space-y-1 ${
                            isCurrentPage ? 'bg-[var(--accent-amber-soft)]/35 -mx-2 px-2 rounded-md' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono tabular-nums text-xs font-bold text-[var(--ink-primary)]">
                              Page {pm.pageNumber} · {pm.hitCount}{' '}
                              {pm.hitCount === 1 ? 'hit' : 'hits'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                onOpenViewer({
                                  doc: selectedDoc,
                                  pageNumber: pm.pageNumber,
                                  keyword: searchResult?.keyword,
                                  matchedPages: selectedDocMatch.pageMatches,
                                  resourceId: selectedResource?.id ?? selectedDoc.resourceId,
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
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
