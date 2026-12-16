import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  CloudUpload,
  Download,
  Globe2,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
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
import { auth, signInWithGoogle, signOutUser } from '../lib/firebase';
import {
  deleteCommunityMap,
  downloadCommunityMap,
  formatCommunityHubError,
  listCommunityMaps,
  publishCommunityMap,
  type CommunityMapListing,
} from '../lib/communityMaps';

export type MapPackModalState =
  | { mode: 'hub' }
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
    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">{label}</div>
  </div>
);

/**
 * Community Maps Hub + Local Map Pack Export/Import:
 * - Browse & download complete study maps published by other users (with skills, subjects, notes, sketches, links & PDFs)
 * - Publish your own study map online via Google Sign-In, or download a local `.lamca-map.json` file
 * - Import any `.lamca-map.json` file from a classmate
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
  const [tabMode, setTabMode] = useState<'hub' | 'export' | 'import'>('hub');
  const [user, setUser] = useState<User | null>(() => auth.currentUser);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Community Hub listing state
  const [hubMaps, setHubMaps] = useState<CommunityMapListing[]>([]);
  const [hubLoading, setHubLoading] = useState(false);
  const [hubError, setHubError] = useState<string | null>(null);
  const [hubSearch, setHubSearch] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Publish to Community Hub form state
  const activeTab = workspace.tabs.find((t) => t.id === activeTabId);
  const [pubTitle, setPubTitle] = useState(activeTab?.name ?? 'My Study Map');
  const [pubDescription, setPubDescription] = useState('');
  const [pubTagsText, setPubTagsText] = useState('');
  const [pubIncludePdfs, setPubIncludePdfs] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [publishedSuccess, setPublishedSuccess] = useState<string | null>(null);

  // Local file export & import state
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exportedName, setExportedName] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<{ name: string; text: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const open = state !== null;
  const isBusy =
    publishing || importing || exporting || Boolean(downloadingId) || Boolean(deletingId);

  useEffect(() => {
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
    });
  }, []);

  const refreshHub = useCallback(async () => {
    setHubLoading(true);
    setHubError(null);
    try {
      const items = await listCommunityMaps(40);
      setHubMaps(items);
    } catch (err) {
      setHubError(
        formatCommunityHubError(
          err,
          'Could not load community maps right now. Please try again.'
        )
      );
      console.error(err);
    } finally {
      setHubLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!state) return;
    setTabMode(state.mode);
    setExporting(false);
    setImporting(false);
    setPublishing(false);
    setExportedName(null);
    setPublishedSuccess(null);
    setExportError(null);
    setHubError(null);
    setAuthError(null);
    setFileError(state.mode === 'import' ? state.error ?? null : null);
    setChosen(state.mode === 'import' ? state.file ?? null : null);
    setPubTitle(activeTab?.name ?? 'My Study Map');
    if (state.mode === 'hub') {
      void refreshHub();
    }
  }, [state, activeTab?.name, refreshHub]);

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
    const boardDocsCount = (workspace.boardDocs ?? []).filter((d) => d.tabId === activeTabId).length;
    const docLinksCount = (workspace.docLinks ?? []).filter((l) => l.tabId === activeTabId).length;
    const pdfBytes = tabPdfs.reduce((sum, d) => sum + d.sizeBytes, 0);

    return {
      skills: workspace.skills.filter((s) => s.tabId === activeTabId).length,
      subjects: workspace.subjects.filter((s) => s.tabId === activeTabId).length,
      resources: tabResources.length,
      learnFirst: workspace.learnFirstLinks.filter((l) => l.tabId === activeTabId).length,
      notes: notesCount,
      docsAndLinks: extLinksCount + boardDocsCount + docLinksCount,
      pdfs: tabPdfs.length,
      pdfBytes,
    };
  }, [workspace, activeTabId, tabPdfs]);

  const filteredHubMaps = useMemo(() => {
    const q = hubSearch.trim().toLowerCase();
    if (!q) return hubMaps;
    return hubMaps.filter((m) => {
      const hay = `${m.title} ${m.description} ${m.authorName} ${m.tags.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [hubMaps, hubSearch]);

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

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setExportError(null);
    setHubError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(formatCommunityHubError(err, 'Could not complete Google sign-in.'));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOutUser();
    } catch (err) {
      setAuthError(formatCommunityHubError(err, 'Could not sign out right now. Please try again.'));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDownloadFromHub = async (listing: CommunityMapListing) => {
    setDownloadingId(listing.id);
    setHubError(null);
    try {
      const pack = await downloadCommunityMap(listing, user);
      await onImport(pack);
      onClose();
    } catch (err) {
      setHubError(formatCommunityHubError(err, 'Unable to download this community map.'));
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDeleteFromHub = async (listing: CommunityMapListing) => {
    setDeletingId(listing.id);
    setHubError(null);
    try {
      await deleteCommunityMap(listing.id);
      setHubMaps((prev) => prev.filter((m) => m.id !== listing.id));
    } catch (err) {
      setHubError(formatCommunityHubError(err, 'Unable to delete this community map.'));
    } finally {
      setDeletingId(null);
    }
  };

  const handlePublishOnline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setPublishing(true);
    setExportError(null);
    setPublishedSuccess(null);
    try {
      const pdfs = pubIncludePdfs ? await onLoadPdfsForShare() : [];
      const pack = buildMapPack(workspace, activeTabId, { pdfs });
      const tags = pubTagsText
        .split(/[,\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const created = await publishCommunityMap({
        pack,
        title: pubTitle,
        description: pubDescription,
        tags,
        user,
      });
      setHubMaps((prev) => [created, ...prev]);
      setPublishedSuccess(`Published "${created.title}" to the Community Map Hub!`);
      setPubDescription('');
      setPubTagsText('');
    } catch (err) {
      setExportError(formatCommunityHubError(err, 'Unable to publish map to the Community Hub.'));
    } finally {
      setPublishing(false);
    }
  };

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
        err instanceof Error ? err.message : 'Lamca could not build the shared map file.'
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
        err instanceof Error ? err.message : 'Lamca could not open this shared map.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Community Maps Hub & Share"
      data-testid="map-pack-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[88vh] ink-card rounded-xl flex flex-col overflow-hidden bg-[var(--bg-surface)]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
          <h2 className="flex items-center gap-2 text-2xl font-bold leading-none text-[var(--ink-primary)] min-w-0">
            <Globe2 className="w-5 h-5 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />
            <span className="truncate">Community Maps Hub</span>
          </h2>

          <div className="flex items-center gap-2">
            {user ? (
              <div className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--ink-primary)]">
                <span className="max-w-[120px] truncate">{user.displayName || 'Signed in'}</span>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={authBusy}
                  title="Sign out"
                  aria-label="Sign out"
                  className="text-[var(--ink-muted)] hover:text-[var(--accent-coral)] p-0.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="hub-google-signin-btn"
                onClick={() => void handleSignIn()}
                disabled={authBusy}
                className="ink-btn h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
              >
                <LogIn className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
                <span>{authBusy ? 'Signing in…' : 'Sign in to Publish'}</span>
              </button>
            )}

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
        </div>

        {authError && (
          <div
            role="alert"
            data-testid="hub-auth-error"
            className="mx-4 mt-3 flex items-start justify-between gap-2 p-2.5 text-xs font-semibold text-[var(--accent-coral)] bg-[var(--accent-coral-soft)] border border-[var(--border-ink)] rounded-lg"
          >
            <span className="inline-flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{authError}</span>
            </span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              aria-label="Dismiss auth error"
              className="p-0.5 hover:opacity-75"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Mode Switcher Tabs */}
        <div className="flex border-b border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-4 pt-2 gap-2 overflow-x-auto">
          <button
            type="button"
            data-testid="share-tab-hub"
            onClick={() => {
              setTabMode('hub');
              if (hubMaps.length === 0) void refreshHub();
            }}
            className={`px-3 py-2 text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${
              tabMode === 'hub'
                ? 'border-[var(--accent-blue)] text-[var(--ink-primary)]'
                : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Browse Community Maps
          </button>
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
            Publish / Export “{activeTab?.name ?? 'this map'}”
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
            Import Local File
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto">
          {/* TAB 1: Community Hub */}
          {tabMode === 'hub' && (
            <div className="p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search
                    className="w-4 h-4 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    data-testid="hub-search-input"
                    value={hubSearch}
                    onChange={(e) => setHubSearch(e.target.value)}
                    placeholder="Search maps by title, topic, tag, or author…"
                    className="w-full h-9 pl-9 pr-3 text-sm bg-[var(--bg-surface-soft)] border border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void refreshHub()}
                  disabled={hubLoading}
                  className="ink-btn h-9 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${hubLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              </div>

              {hubError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 text-xs font-semibold text-[var(--accent-coral)] bg-[var(--accent-coral-soft)] border border-[var(--border-ink)] rounded-lg"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{hubError}</span>
                </div>
              )}

              {hubLoading && hubMaps.length === 0 ? (
                <div className="py-12 flex items-center justify-center gap-2 text-sm text-[var(--ink-secondary)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-blue)]" aria-hidden="true" />
                  <span>Loading community study maps…</span>
                </div>
              ) : filteredHubMaps.length === 0 ? (
                <div className="py-10 px-6 text-center rounded-xl bg-[var(--bg-surface-soft)] border border-dashed border-[var(--border-subtle)] space-y-3">
                  <Globe2 className="w-8 h-8 text-[var(--ink-muted)] mx-auto" aria-hidden="true" />
                  <div className="space-y-1">
                    <div className="text-base font-bold text-[var(--ink-primary)]">
                      {hubSearch.trim()
                        ? 'No community maps match your search'
                        : 'No community maps published yet'}
                    </div>
                    <p className="text-xs text-[var(--ink-secondary)] max-w-md mx-auto">
                      Be the first to share your study map with the community, or import a classmate’s .lamca-map.json file.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTabMode('export')}
                      className="ink-btn-primary h-9 px-4 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Publish My Map</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTabMode('import')}
                      className="ink-btn h-9 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Import Local File</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5" data-testid="hub-maps-list">
                  {filteredHubMaps.map((item) => {
                    const isOwner = Boolean(user && user.uid === item.authorUid);
                    const isDownloading = downloadingId === item.id;
                    const isDeleting = deletingId === item.id;
                    return (
                      <div
                        key={item.id}
                        data-testid="community-map-card"
                        className="p-3.5 rounded-xl bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-bold text-[var(--ink-primary)] truncate">
                              {item.title}
                            </h3>
                            {item.hasPdfs && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-blue-soft)] border border-[var(--border-ink)] text-[11px] font-bold text-[var(--accent-blue)]">
                                <BookOpen className="w-3 h-3" aria-hidden="true" />
                                <span>{item.pdfCount} PDF{item.pdfCount === 1 ? '' : 's'}</span>
                              </span>
                            )}
                          </div>

                          {item.description && (
                            <p className="text-xs text-[var(--ink-secondary)] line-clamp-2">
                              {item.description}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--ink-muted)]">
                            <span>By <strong className="text-[var(--ink-secondary)]">{item.authorName}</strong></span>
                            <span aria-hidden="true">·</span>
                            <span>{item.skillCount} skills · {item.resourceCount} topics</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatFileSize(item.totalBytes)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.downloadCount} downloads</span>
                          </div>

                          {item.tags.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {item.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--ink-secondary)]"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid="community-map-download-btn"
                            disabled={isDownloading || isDeleting}
                            onClick={() => void handleDownloadFromHub(item)}
                            className="ink-btn-primary h-9 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {isDownloading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>{isDownloading ? 'Downloading…' : 'Download Map'}</span>
                          </button>

                          {isOwner && (
                            <button
                              type="button"
                              disabled={isDeleting || isDownloading}
                              onClick={() => void handleDeleteFromHub(item)}
                              aria-label={`Delete ${item.title} from hub`}
                              title="Remove your published map"
                              className="ink-btn h-9 w-9 rounded-lg inline-flex items-center justify-center text-[var(--accent-coral)] disabled:opacity-40"
                            >
                              {isDeleting ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Publish Online & Export Local File */}
          {tabMode === 'export' && (
            <div className="p-4 sm:p-5 space-y-5">
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                <CountTile value={exportCounts.skills} label="Skills" />
                <CountTile value={exportCounts.subjects} label="Subjects" />
                <CountTile value={exportCounts.resources} label="Topics" />
                <CountTile value={exportCounts.notes} label="Notes" />
                <CountTile value={exportCounts.docsAndLinks} label="Links" />
                <CountTile value={exportCounts.pdfs} label="PDFs" />
              </div>

              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                Sharing bundles your <strong className="text-[var(--ink-primary)]">Skills, Subjects, Topics, Notes, Sketches, Learn-First links, Doc links, and PDFs</strong>. Personal study hours, calendar logs, recall history, and Done ticks always stay private on your device.
              </p>

              {/* Section A: Publish Online to Community Hub */}
              <div className="p-4 rounded-xl bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CloudUpload className="w-4 h-4 text-[var(--accent-blue)]" aria-hidden="true" />
                    <h3 className="text-base font-bold text-[var(--ink-primary)]">
                      Publish to Community Map Hub
                    </h3>
                  </div>
                </div>

                {!user ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <p className="text-xs text-[var(--ink-secondary)]">
                      Sign in with Google so other learners can browse and download your map in one click.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleSignIn()}
                      disabled={authBusy}
                      className="ink-btn-primary h-9 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{authBusy ? 'Signing in…' : 'Sign in with Google'}</span>
                    </button>
                  </div>
                ) : exportCounts.skills === 0 ? (
                  <p className="text-xs font-semibold text-[var(--accent-amber)]">
                    This map is empty — add at least one Skill before publishing.
                  </p>
                ) : (
                  <form onSubmit={(e) => void handlePublishOnline(e)} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">
                          Map Title
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={120}
                          value={pubTitle}
                          onChange={(e) => setPubTitle(e.target.value)}
                          placeholder="e.g. Organic Chemistry Foundations"
                          className="w-full h-9 px-2.5 text-sm bg-[var(--bg-surface)] border border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">
                          Tags (comma-separated)
                        </label>
                        <input
                          type="text"
                          value={pubTagsText}
                          onChange={(e) => setPubTagsText(e.target.value)}
                          placeholder="biology, exam-prep, freshman"
                          className="w-full h-9 px-2.5 text-sm bg-[var(--bg-surface)] border border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">
                        Short Description
                      </label>
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={pubDescription}
                        onChange={(e) => setPubDescription(e.target.value)}
                        placeholder="What does this study map cover?"
                        className="w-full px-2.5 py-2 text-sm bg-[var(--bg-surface)] border border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] focus:outline-none resize-none"
                      />
                    </div>

                    {exportCounts.pdfs > 0 && (
                      <label className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-primary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={pubIncludePdfs}
                          onChange={(e) => setPubIncludePdfs(e.target.checked)}
                          className="w-4 h-4 accent-[var(--accent-blue)]"
                        />
                        <span>
                          Include {exportCounts.pdfs} attached PDF{exportCounts.pdfs === 1 ? '' : 's'} ({formatFileSize(exportCounts.pdfBytes)} — max 8.5 MB online)
                        </span>
                      </label>
                    )}

                    <button
                      type="submit"
                      data-testid="community-map-publish-btn"
                      disabled={publishing || !pubTitle.trim()}
                      className="ink-btn-primary h-9 px-4 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {publishing ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <CloudUpload className="w-4 h-4" aria-hidden="true" />
                      )}
                      <span>{publishing ? 'Publishing to Community Hub…' : 'Publish Map Online'}</span>
                    </button>
                  </form>
                )}

                {publishedSuccess && (
                  <div className="flex items-start gap-2 p-2.5 text-xs font-semibold text-[var(--accent-sage)] bg-[var(--accent-sage-soft)] border border-[var(--border-ink)] rounded-lg">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{publishedSuccess}</span>
                  </div>
                )}
              </div>

              {/* Section B: Local File Export */}
              <div className="p-4 rounded-xl bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-[var(--ink-primary)]">
                      Download Local Map File (.lamca-map.json)
                    </h3>
                    <p className="text-xs text-[var(--ink-secondary)]">
                      Export everything offline (including large PDFs) as one file to send directly to classmates.
                    </p>
                  </div>
                </div>

                {exportCounts.skills === 0 ? (
                  <p className="text-xs font-semibold text-[var(--accent-amber)]">
                    This map is empty — add a Skill first to export it.
                  </p>
                ) : (
                  <button
                    type="button"
                    data-testid="map-pack-export-btn"
                    disabled={exporting}
                    onClick={() => void handleExport()}
                    className="ink-btn inline-flex items-center gap-2 h-9 px-4 text-xs font-bold rounded-lg disabled:opacity-50"
                  >
                    {exporting ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>{exporting ? 'Packing map & PDFs…' : 'Download shared map file'}</span>
                  </button>
                )}

                {exportedName && (
                  <div className="flex items-start gap-2 p-2.5 text-xs font-semibold text-[var(--accent-sage)] bg-[var(--accent-sage-soft)] border border-[var(--border-ink)] rounded-lg">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Saved <strong>{exportedName}</strong>! Send that file to a classmate — they can open it under “Import Local File”.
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

          {/* TAB 3: Import Local .lamca-map.json File */}
          {tabMode === 'import' && (
            <div className="p-5 space-y-4">
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                Opening a shared map adds it as a brand-new tab with all its topics, notes, sketches, doc links, and PDFs. Your existing maps stay untouched.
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
