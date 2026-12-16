import React from 'react';
import { AlertTriangle, FolderOpen, RefreshCw, X } from 'lucide-react';
import type { StartupReport } from '../hooks/useWorkspaceStore';
import { isElectronDesktop } from '../lib/desktop';

interface StartupNoticeProps {
  report: StartupReport;
  onShowDataFolder: () => void;
  onRetryLoad?: () => void;
  onDismiss: () => void;
}

const MAX_REPAIRS_SHOWN = 6;

export const StartupNotice: React.FC<StartupNoticeProps> = ({
  report,
  onShowDataFolder,
  onRetryLoad,
  onDismiss,
}) => {
  if (report.kind === 'ok') return null;

  const blocking = report.kind === 'newer' || report.kind === 'locked';
  const showFolder = isElectronDesktop();
  let title: string;
  let body: React.ReactNode;

  if (report.kind === 'repaired') {
    title = 'Some of your maps needed fixing';
    const shown = report.repairs.slice(0, MAX_REPAIRS_SHOWN);
    const more = report.repairs.length - shown.length;
    body = (
      <>
        <p>Lamca opened your maps and fixed a few entries that were damaged:</p>
        <ul className="list-disc pl-5 space-y-0.5">
          {shown.map((line, idx) => (
            <li key={idx}>{line}</li>
          ))}
          {more > 0 && <li>…and {more} more.</li>}
        </ul>
      </>
    );
  } else if (report.kind === 'locked') {
    title = 'Your saved maps file is locked or unreadable';
    body = (
      <>
        <p>
          Lamca tried reading your saved maps several times, but another program (such as cloud sync
          or antivirus) or file permissions blocked access.
        </p>
        <p className="font-semibold text-[var(--ink-primary)]">
          Saving is paused in read-only recovery mode so your maps on disk are never overwritten.
        </p>
        {report.error && (
          <p className="px-3 py-2 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--ink-muted)] break-words">
            {report.code ? `[${report.code}] ` : ''}
            {report.error}
          </p>
        )}
      </>
    );
  } else if (report.kind === 'unreadable') {
    title = 'Lamca could not open your saved maps';
    body = (
      <>
        <p>
          Your saved maps could not be read, so Lamca started with an empty map. Nothing was deleted or overwritten.
        </p>
        {report.errors.length > 0 && (
          <p className="text-[var(--ink-muted)]">Details: {report.errors.slice(0, 3).join(' ')}</p>
        )}
      </>
    );
  } else {
    title = 'Your maps were saved by a newer Lamca';
    body = (
      <>
        <p>{report.message}</p>
        <p>To keep them safe, this version will not open or change them.</p>
      </>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid={report.kind === 'locked' ? 'startup-recovery-screen' : 'startup-notice'}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 p-4"
    >
      <div className="w-full max-w-lg ink-card rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
          <h2 className="flex items-center gap-2 font-display text-xl text-[var(--ink-primary)]">
            <AlertTriangle className="w-4 h-4 text-[var(--accent-amber)]" aria-hidden="true" />
            {title}
          </h2>
          {!blocking && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close"
              className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="p-4 space-y-3 text-xs leading-relaxed text-[var(--ink-secondary)] bg-[var(--bg-surface)]">
          {body}
        </div>
        <div className="flex justify-end gap-2 px-4 py-3 bg-[var(--bg-surface-soft)] border-t border-[var(--border-subtle)]">
          {showFolder && (
            <button
              type="button"
              onClick={onShowDataFolder}
              className="ink-btn inline-flex items-center gap-1.5 h-8 px-3 text-xs font-bold rounded-md"
            >
              <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
              Show Data Folder
            </button>
          )}
          {report.kind === 'locked' && onRetryLoad && (
            <button
              type="button"
              onClick={onRetryLoad}
              className="ink-btn-primary inline-flex items-center gap-1.5 h-8 px-4 text-xs font-bold rounded-md"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry Loading
            </button>
          )}
          {!blocking && (
            <button
              type="button"
              onClick={onDismiss}
              className="ink-btn-primary h-8 px-4 text-xs font-bold rounded-md"
            >
              OK
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
