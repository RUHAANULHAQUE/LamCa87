import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  Share2,
  Upload,
  X,
} from 'lucide-react';
import type { ResourcePdfIndexRecord, WorkspaceData } from '../types/lamca';
import {
  buildMapPack,
  mapPackFileName,
  materializeMapPack,
  readMapPack,
  summarizeMapPack,
  type ParsedMapPack,
  type ShareablePdfInput,
} from '../lib/mapPack';
import { formatFileSize } from '../lib/documentSearch';

export type MapPackModalState =
  | { mode: 'export' }
  | { mode: 'import'; file?: { name: string; text: string }; error?: string }
  | null;

interface MapPackModalProps {
  state: MapPackModalState;
  workspace: WorkspaceData;
  activeTabId: string;
  tabPdfs: ResourcePdfIndexRecord[];
  onLoadPdfsForShare: () => Promise<ShareablePdfInput[]>;
  onClose: () => void;
  onImport: (
    pack: ParsedMapPack
  ) => Promise<{ mapName: string; droppedLinks: number }> | { mapName: string; droppedLinks: number };
}

const MAX_PACK_BYTES = 180 * 1024 * 1024;

export async function readPackFile(file: File): Promise<{ name: string; text: string } | string> {
  if (file.size > MAX_PACK_BYTES) return 'This file is too large to open as a shared map.';
  try {
    return { name: file.name, text: await file.text() };
  } catch {
    return 'Lamca could not read this file.';
  }
}

const CountTile: React.FC<{ value: number; label: string }> = ({ value, label }) => (
  <div className="p-2 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-lg text-center">
    <div
      data-testid="map-pack-count-value"
      className="tabular-nums text-base font-bold text-[var(--ink-primary)]"
    >
      {value}
    </div>
    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
      {label}
    </div>
  </div>
);

/**
 * Local Offline Map Pack Export & Import (.lamca-map.json):
 * - Export the active study map (Skills, Subjects, Topics, Notes, Sketches, Learn-First links, External links, and PDFs)
 * - Import any local .lamca-map.json file as a brand-new study map tab
 */
export const MapPackModal: React.FC<MapPackModalProps> = ({
  state,
  workspace,
  activeTabId,
  tabPdfs,
  onLoadPdfsForShare,
  onClose,
  onImport,
}) => {
  const [tabMode, setTabMode] = useState<'export' | 'import'>('export');
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exportedName, setExportedName] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<{ name: string; text: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeTab = workspace.tabs.find((t) => t.id === activeTabId);
  const open = state !== null;
  const isBusy = importing || exporting;

  useEffect(() => {
    if (!state) return;
    setTabMode(state.mode);
    setExporting(false);
    setImporting(false);
    setExportedName(null);
    setExportError(null);
    setFileError(state.mode === 'import' ? state.error ?? null : null);
    setChosen(state.mode === 'import' ? state.file ?? null : null);
  }, [state]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!isBusy) onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, isBusy, onClose]);

  const exportCounts = useMemo(() => {
    const tabResources = workspace.resources.filter((r) => r.tabId === activeTabId);
    const notesCount = tabResources.filter((r) => r.referenceNotes.trim().length > 0).length;
    const extLinksCount = tabResources.reduce((sum, r) => sum + r.links.length, 0);
    const pdfBytes = tabPdfs.reduce((sum, d) => sum + d.sizeBytes, 0);

    return {
      skills: workspace.skills.filter((s) => s.tabId === activeTabId).length,
      subjects: workspace.subjects.filter((s) => s.tabId === activeTabId).length,
      resources: tabResources.length,
      learnFirst: workspace.learnFirstLinks.filter((l) => l.tabId === activeTabId).length,
      notes: notesCount,
      links: extLinksCount,
      pdfs: tabPdfs.length,
      pdfBytes,
    };
  }, [workspace, activeTabId, tabPdfs]);

  const preview = useMemo(() => {
    if (!chosen) return null;
    let raw: unknown;
    try {
      raw = JSON.parse(chosen.text);
    } catch {
      return {
        ok: false as const,
        error: 'This file is not a shared Lamca map. Shared maps end in .lamca-map.json.',
      };
    }
    const read = readMapPack(raw);
    if (!read.ok) return read;
    let n = 0;
    const trial = materializeMapPack(read.pack, {
      makeId: (prefix) => `${prefix}-preview-${(n += 1)}`,
      takenMapNames: workspace.tabs.map((t) => t.name),
    });
    return {
      ok: true as const,
      pack: read.pack,
      skipped: read.skipped,
      droppedLinks: trial.droppedLinks,
      mapName: trial.tab.name,
      counts: summarizeMapPack(read.pack),
    };
  }, [chosen, workspace.tabs]);

  if (!state) return null;

  const handleExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const pdfs = await onLoadPdfsForShare();
      const pack = buildMapPack(workspace, activeTabId, { pdfs });
      const fileName = mapPackFileName(pack.name);
      const blob = new Blob([JSON.stringify(pack)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setExportedName(fileName);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Lamca could not build the map pack file.'
      );
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const result = await readPackFile(file);
    if (typeof result === 'string') {
      setChosen(null);
      setFileError(result);
    } else {
      setFileError(null);
      setChosen(result);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview?.ok) return;
    setImporting(true);
    setFileError(null);
    try {
      await onImport(preview.pack);
      onClose();
    } catch (err) {
      setFileError(
        err instanceof Error ? err.message : 'Lamca could not open this map pack file.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Local Map Packs"
      data-testid="map-pack-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[86vh] ink-card rounded-xl flex flex-col overflow-hidden bg-[var(--bg-surface)]">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
          <h2 className="flex items-center gap-2 font-display text-2xl leading-none text-[var(--ink-primary)] min-w-0">
            <Share2 className="w-5 h-5 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />
            <span className="truncate">Map Packs</span>
          </h2>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              if (!isBusy) onClose();
            }}
            aria-label="Close"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex border-b border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-4 pt-2 gap-2 overflow-x-auto">
          <button
            type="button"
            data-testid="share-tab-export"
            onClick={() => setTabMode('export')}
            className={`px-3 py-2 text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${
              tabMode === 'export'
                ? 'border-[var(--accent-blue)] text-[var(--ink-primary)]'
                : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Export “{activeTab?.name ?? 'this map'}”
          </button>
          <button
            type="button"
            data-testid="share-tab-import"
            onClick={() => setTabMode('import')}
            className={`px-3 py-2 text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${
              tabMode === 'import'
                ? 'border-[var(--accent-blue)] text-[var(--ink-primary)]'
                : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Import .lamca-map.json
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto">
          {tabMode === 'export' && (
            <div className="p-4 sm:p-5 space-y-4">
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                <CountTile value={exportCounts.skills} label="Skills" />
                <CountTile value={exportCounts.subjects} label="Subjects" />
                <CountTile value={exportCounts.resources} label="Topics" />
                <CountTile value={exportCounts.notes} label="Notes" />
                <CountTile value={exportCounts.links} label="Links" />
                <CountTile value={exportCounts.pdfs} label="PDFs" />
              </div>

              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                Export bundles your{' '}
                <strong className="text-[var(--ink-primary)]">
                  Skills, Subjects, Topics, Notes, Sketches, Learn-First links, External links, and PDFs
                </strong>{' '}
                into one offline <code className="font-mono">.lamca-map.json</code> file. Personal study logs, calendar drawings, recall history, and Done ticks stay private on your device.
              </p>

              <div className="p-4 rounded-xl bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                    Download Local Map Pack (.lamca-map.json)
                  </h3>
                  {exportCounts.pdfs > 0 && (
                    <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                      Includes {exportCounts.pdfs} attached PDF{exportCounts.pdfs === 1 ? '' : 's'} ({formatFileSize(exportCounts.pdfBytes)}).
                    </p>
                  )}
                </div>

                {exportCounts.skills === 0 ? (
                  <p className="text-xs font-semibold text-[var(--accent-amber)]">
                    This map is empty — add at least one Skill before exporting it.
                  </p>
                ) : (
                  <button
                    type="button"
                    data-testid="map-pack-export-btn"
                    disabled={exporting}
                    onClick={() => void handleExport()}
                    className="ink-btn-primary inline-flex items-center gap-2 h-9.5 px-4 text-xs font-bold rounded-lg disabled:opacity-50"
                  >
                    {exporting ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>{exporting ? 'Packing map & PDFs…' : 'Download .lamca-map.json'}</span>
                  </button>
                )}

                {exportedName && (
                  <div className="flex items-start gap-2 p-2.5 text-xs font-semibold text-[var(--accent-sage)] bg-[var(--accent-sage-soft)] border border-[var(--border-ink)] rounded-lg">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Saved <strong>{exportedName}</strong>! Share that file with a classmate — they can open it under “Import .lamca-map.json”.
                    </span>
                  </div>
                )}
              </div>

              {exportError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 text-xs font-semibold text-[var(--accent-coral)] bg-[var(--accent-coral-soft)] border border-[var(--border-ink)] rounded-lg"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{exportError}</span>
                </div>
              )}
            </div>
          )}

          {tabMode === 'import' && (
            <div className="p-4 sm:p-5 space-y-4">
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                Opening a map pack adds it as a brand-new tab with all its topics, notes, sketches, links, and attached PDFs. Your existing maps stay untouched.
              </p>

              {preview?.ok ? (
                <div
                  data-testid="map-pack-preview"
                  className="p-3.5 bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] rounded-xl space-y-3"
                >
                  <div className="text-xl font-bold text-[var(--ink-primary)] break-words">
                    {preview.mapName}
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    <CountTile value={preview.counts.skills} label="Skills" />
                    <CountTile value={preview.counts.subjects} label="Subjects" />
                    <CountTile value={preview.counts.resources} label="Topics" />
                    <CountTile value={preview.counts.notes} label="Notes" />
                    <CountTile value={preview.counts.totalLinks} label="Links" />
                    <CountTile value={preview.counts.pdfs} label="PDFs" />
                  </div>

                  {(preview.skipped > 0 || preview.droppedLinks > 0) && (
                    <p className="text-xs font-semibold text-[var(--accent-amber)] leading-relaxed">
                      {preview.skipped > 0 && `${preview.skipped} damaged entries will be skipped. `}
                      {preview.droppedLinks > 0 &&
                        `${preview.droppedLinks} duplicate or looping learn-first links were left out.`}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="map-pack-import-btn"
                      disabled={importing}
                      onClick={() => void handleConfirmImport()}
                      className="ink-btn-primary inline-flex items-center gap-1.5 h-9 px-4 text-xs font-bold rounded-lg disabled:opacity-50"
                    >
                      {importing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{importing ? 'Opening map…' : 'Open as a new map'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="ink-btn h-9 px-3 text-xs font-bold rounded-lg"
                    >
                      Choose another file
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="map-pack-choose-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="ink-btn-primary inline-flex items-center gap-2 h-10 px-4 text-xs font-bold rounded-lg"
                >
                  <Upload className="w-4 h-4" aria-hidden="true" />
                  <span>Choose a .lamca-map.json file</span>
                </button>
              )}

              {(fileError || (preview && !preview.ok)) && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 text-xs font-semibold text-[var(--accent-coral)] bg-[var(--accent-coral-soft)] border border-[var(--border-ink)] rounded-lg"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{fileError ?? (preview && !preview.ok ? preview.error : '')}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          data-testid="map-pack-file-input"
          onChange={handleFileChange}
        />
      </div>
    </div>
  );
};
