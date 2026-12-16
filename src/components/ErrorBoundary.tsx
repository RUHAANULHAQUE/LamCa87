import React from 'react';
import { AlertTriangle, FolderOpen, RefreshCw } from 'lucide-react';
import { desktopApi, isElectronDesktop } from '../lib/desktop';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error && error.message ? error.message : 'An unexpected rendering error occurred.';
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('Lamca caught an unexpected UI error:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const showFolder = isElectronDesktop();

    return (
      <div
        role="alert"
        data-testid="error-boundary-fallback"
        className="h-screen w-screen flex items-center justify-center p-6 notebook-paper text-[var(--ink-primary)]"
      >
        <div className="w-full max-w-md ink-card rounded-xl overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-3.5 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
            <AlertTriangle className="w-5 h-5 text-[var(--accent-amber)] shrink-0" aria-hidden="true" />
            <h1 className="font-display text-2xl text-[var(--ink-primary)]">
              Lamca ran into a snag
            </h1>
          </div>
          <div className="p-5 space-y-3 text-xs leading-relaxed text-[var(--ink-secondary)] bg-[var(--bg-surface)]">
            <p>
              Something unexpected interrupted the screen, so Lamca paused here to keep your work
              safe. Your saved maps remain untouched on disk.
            </p>
            {this.state.errorMessage && (
              <p className="px-3 py-2 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--ink-muted)] break-words">
                {this.state.errorMessage}
              </p>
            )}
          </div>
          <div className="flex items-center justify-end gap-2 px-5 py-3 bg-[var(--bg-surface-soft)] border-t border-[var(--border-subtle)]">
            {showFolder && (
              <button
                type="button"
                onClick={() => void desktopApi().showDataFolder()}
                className="ink-btn inline-flex items-center gap-1.5 h-8 px-3 text-xs font-bold rounded-md"
              >
                <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                Show Data Folder
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="ink-btn-primary inline-flex items-center gap-1.5 h-8 px-4 text-xs font-bold rounded-md"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reload Lamca
            </button>
          </div>
        </div>
      </div>
    );
  }
}
