import React from 'react';
import { BookOpen, ExternalLink, FileText, Loader2, Maximize, Search, StickyNote, X } from 'lucide-react';
import type { GlobalSearchResult } from '../lib/globalSearch';

interface MapDockProps {
  bottomClass: string;
  onFit: () => void;
  searchOpen: boolean;
  searchQuery: string;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchResults: GlobalSearchResult[];
  textsLoading?: boolean;
  onOpenSearch: () => void;
  onCloseSearch: () => void;
  onSearchQueryChange: (query: string) => void;
  onPickResult: (result: GlobalSearchResult) => void;
}

function renderResultIcon(kind: GlobalSearchResult['kind']) {
  switch (kind) {
    case 'note':
      return <StickyNote className="w-3.5 h-3.5 text-[var(--accent-amber)] shrink-0" aria-hidden="true" />;
    case 'pdf_doc':
    case 'pdf_page':
      return <BookOpen className="w-3.5 h-3.5 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />;
    case 'link':
      return <ExternalLink className="w-3.5 h-3.5 text-[var(--accent-sage)] shrink-0" aria-hidden="true" />;
    default:
      return <FileText className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" aria-hidden="true" />;
  }
}

/** Floating sketchbook dock at the bottom of the 3D map: Fit whole map + Unified Search. */
export const MapDock: React.FC<MapDockProps> = ({
  bottomClass,
  onFit,
  searchOpen,
  searchQuery,
  searchInputRef,
  searchResults,
  textsLoading = false,
  onOpenSearch,
  onCloseSearch,
  onSearchQueryChange,
  onPickResult,
}) => (
  <div
    className={`absolute left-1/2 -translate-x-1/2 ${bottomClass} z-20 flex items-center gap-2 px-2.5 py-1.5 ink-card rounded-xl`}
  >
    <button
      type="button"
      data-testid="camera-preset-fit"
      onClick={onFit}
      title="Show the whole map"
      className="inline-flex items-center gap-1.5 h-8 px-2.5 text-sm font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)] rounded-lg transition-colors"
    >
      <Maximize className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
      <span>Fit map</span>
    </button>

    <div className="h-5 w-px bg-[var(--border-subtle)]" />

    <div className="relative">
      {searchOpen ? (
        <div className="flex items-center gap-1.5 px-1">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
          <input
            ref={searchInputRef}
            data-testid="map-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Search map, notes, and PDFs…"
            aria-label="Search map, notes, and PDFs"
            className="w-52 sm:w-72 h-8 text-sm bg-transparent text-[var(--ink-primary)] placeholder-[var(--ink-muted)] focus:outline-none"
          />
          {textsLoading && (
            <Loader2
              className="w-3.5 h-3.5 animate-spin text-[var(--accent-blue)] shrink-0"
              aria-label="Indexing PDF text"
            />
          )}
          <button
            type="button"
            onClick={onCloseSearch}
            aria-label="Close Search"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          data-testid="map-dock-search-btn"
          onClick={onOpenSearch}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 text-sm font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)] rounded-lg transition-colors"
        >
          <Search className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
          <span>Search</span>
          <kbd className="text-xs text-[var(--ink-secondary)] px-1.5 py-0.5 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded">
            /
          </kbd>
        </button>
      )}

      {searchOpen && (
        <div
          data-testid="map-search-results"
          className="absolute bottom-11 right-0 w-[330px] sm:w-[420px] max-h-[380px] overflow-y-auto ink-card rounded-xl p-1.5 space-y-1"
        >
          <div className="px-2.5 py-1 flex items-center justify-between text-xs text-[var(--ink-muted)] border-b border-[var(--border-subtle)]">
            <span>
              {searchQuery.trim()
                ? `${searchResults.length} ${searchResults.length === 1 ? 'match' : 'matches'} across map, notes & docs`
                : 'Map topics, notebook notes & PDFs'}
            </span>
            {textsLoading && <span className="text-[var(--accent-blue)] font-semibold">Reading PDFs…</span>}
          </div>

          {searchResults.length === 0 ? (
            <div className="px-3 py-4 text-center text-sm text-[var(--ink-muted)]">
              No matches in map topics, notebook notes, or PDFs.
            </div>
          ) : (
            searchResults.map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`search-result-${item.kind}`}
                onClick={() => onPickResult(item)}
                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[var(--bg-surface-soft)] transition-colors space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 min-w-0">
                    {item.kind === 'topic' ? (
                      <span
                        className="w-2.5 h-2.5 rounded-sm border border-[var(--border-ink)] shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                    ) : (
                      renderResultIcon(item.kind)
                    )}
                    <span className="font-bold text-sm text-[var(--ink-primary)] truncate">
                      {item.title}
                    </span>
                  </span>
                  <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] shrink-0">
                    {item.badge}
                  </span>
                </div>

                <div className="text-xs text-[var(--ink-muted)] truncate pl-5">
                  {item.subtitle}
                </div>

                {item.segments && item.segments.length > 0 && (
                  <p className="text-xs text-[var(--ink-secondary)] leading-snug line-clamp-2 pl-5">
                    {item.segments.map((seg, i) =>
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
              </button>
            ))
          )}
        </div>
      )}
    </div>
  </div>
);
