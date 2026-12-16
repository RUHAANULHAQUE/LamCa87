import React, { useEffect } from 'react';
import { Redo2, Undo2, X } from 'lucide-react';
import type { HistoryNotice } from '../types/lamca';

const NOTICE_TIMEOUT_MS = 6000;

interface UndoToastProps {
  notice: HistoryNotice | null;
  onUndo: () => void;
  onRedo: () => void;
  onDismiss: () => void;
}

export const UndoToast: React.FC<UndoToastProps> = ({ notice, onUndo, onRedo, onDismiss }) => {
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(onDismiss, NOTICE_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [notice, onDismiss]);

  if (!notice) return null;
  const isUndo = notice.action === 'undo';

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="undo-toast"
      className="fixed bottom-5 right-5 z-50 flex items-center gap-3 px-4 py-3 rounded-xl ink-card max-w-md"
    >
      <span className="text-xs font-semibold text-[var(--ink-primary)]">{notice.message}</span>
      <button
        type="button"
        onClick={isUndo ? onUndo : onRedo}
        className="ink-btn-primary inline-flex items-center gap-1 h-7 px-2.5 text-xs font-bold rounded-md whitespace-nowrap shrink-0"
      >
        {isUndo ? (
          <Undo2 className="w-3 h-3" aria-hidden="true" />
        ) : (
          <Redo2 className="w-3 h-3" aria-hidden="true" />
        )}
        <span>{isUndo ? 'Undo' : 'Redo'}</span>
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notice"
        className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
