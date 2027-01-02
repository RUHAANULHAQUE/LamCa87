import React from 'react';
import { Monitor, FolderLock, HardDrive } from 'lucide-react';

/**
 * Clean, themed gate shown when Lamca is opened outside the Electron desktop shell.
 * Keeps all study maps, PDFs, sketches, and calendar marks strictly local to the desktop filesystem.
 */
export const DesktopRequiredScreen: React.FC = () => {
  return (
    <div
      data-testid="desktop-required-screen"
      className="min-h-screen w-full notebook-paper flex items-center justify-center p-6 text-[var(--ink-primary)]"
    >
      <main className="w-full max-w-md ink-card rounded-2xl p-7 space-y-5 bg-[var(--bg-surface)]">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-[var(--accent-blue-soft)] border-[1.5px] border-[var(--border-ink)] flex items-center justify-center shrink-0">
            <Monitor className="w-6 h-6 text-[var(--accent-blue)]" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-3xl leading-none text-[var(--ink-primary)]">
              Lamca Desktop Required
            </h1>
            <p className="text-xs font-semibold text-[var(--ink-secondary)] mt-1">
              Local-first 3D study sketchbook
            </p>
          </div>
        </div>

        <p className="text-sm text-[var(--ink-secondary)] leading-relaxed">
          Lamca stores your study maps, attached PDFs, hand-drawn calendar marks, and notes directly
          in your computer’s local folder—never in browser storage or the cloud.
        </p>

        <div className="space-y-2.5 p-3.5 rounded-xl bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-xs text-[var(--ink-secondary)]">
          <div className="flex items-start gap-2.5">
            <HardDrive className="w-4 h-4 text-[var(--accent-amber)] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Launch the <strong className="text-[var(--ink-primary)]">Lamca desktop app</strong>{' '}
              (or run <code className="font-mono text-[11px] font-bold text-[var(--ink-primary)]">npm run app:dev</code>{' '}
              during development) to open your sketchbook.
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <FolderLock className="w-4 h-4 text-[var(--accent-sage)] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              All files remain offline on your device and can be exported anytime as portable{' '}
              <code className="font-mono text-[11px] font-bold text-[var(--ink-primary)]">.lamca-map.json</code>{' '}
              packs or full JSON backups.
            </span>
          </div>
        </div>
      </main>
    </div>
  );
};
