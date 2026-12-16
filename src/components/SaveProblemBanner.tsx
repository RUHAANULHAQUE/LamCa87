import React from 'react';
import { AlertTriangle, FolderOpen } from 'lucide-react';
import { isElectronDesktop } from '../lib/desktop';

interface SaveProblemBannerProps {
  problem: string;
  onShowDataFolder: () => void;
}

export const SaveProblemBanner: React.FC<SaveProblemBannerProps> = ({
  problem,
  onShowDataFolder,
}) => (
  <div
    role="alert"
    data-testid="save-problem-banner"
    className="flex items-center gap-3 px-4 py-2 bg-[var(--accent-amber-soft)] border-b-[1.5px] border-[var(--border-ink)] text-xs text-[var(--ink-primary)]"
  >
    <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--accent-amber)]" aria-hidden="true" />
    <p className="flex-1 min-w-0 leading-relaxed">
      <strong className="font-bold">Your latest changes are not saved</strong> because {problem}. Lamca keeps trying, so keep it open until this message goes away.
    </p>
    {isElectronDesktop() && (
      <button
        type="button"
        onClick={onShowDataFolder}
        className="ink-btn inline-flex items-center gap-1.5 h-7 px-2.5 shrink-0 rounded-md text-xs font-bold"
      >
        <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
        Show Data Folder
      </button>
    )}
  </div>
);
