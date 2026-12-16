import React, { useEffect, useRef, useState } from 'react';
import { Download, FolderOpen, RotateCcw, Upload, X, CheckCircle2, AlertCircle } from 'lucide-react';
import type { WorkspaceData } from '../types/lamca';
import { desktopApi, isElectronDesktop } from '../lib/desktop';
import { localDateKey } from '../lib/masteryEngine';

interface BackupModalProps {
  open: boolean;
  workspace: WorkspaceData;
  onClose: () => void;
  onImport: (raw: unknown) => { ok: true; repairs: string[] } | { ok: false; errors: string[] };
  onResetBlank: () => void;
}

export const BackupModal: React.FC<BackupModalProps> = ({
  open,
  workspace,
  onClose,
  onImport,
  onResetBlank,
}) => {
  const desktop = desktopApi();
  const showDataFolderBtn = isElectronDesktop();
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingImport, setPendingImport] = useState<{ fileName: string; data: unknown } | null>(
    null
  );
  const [confirmingClear, setConfirmingClear] = useState(false);

  useEffect(() => {
    if (!open) return;
    setImportErrors([]);
    setImportSuccess(null);
    setPendingImport(null);
    setConfirmingClear(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const handleExport = () => {
    const payload: WorkspaceData = {
      ...workspace,
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lamca-backup-${localDateKey(new Date())}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportErrors([]);
    setImportSuccess(null);
    if (file.size > MAX_BACKUP_BYTES) {
      setImportErrors(['This file is too large to open as a Lamca backup (limit: 50 MB).']);
      return;
    }
    try {
      const text = await file.text();
      setConfirmingClear(false);
      setPendingImport({ fileName: file.name, data: JSON.parse(text) });
    } catch {
      setImportErrors(['This file is not a Lamca backup. Choose a .json file exported from Lamca.']);
    }
  };

  const confirmImport = () => {
    if (!pendingImport) return;
    const res = onImport(pendingImport.data);
    if (res.ok) {
      const fixed =
        res.repairs.length > 0
          ? ` ${res.repairs.length} damaged ${res.repairs.length === 1 ? 'entry was' : 'entries were'} fixed.`
          : '';
      setImportSuccess(`Imported "${pendingImport.fileName}".${fixed} Undo brings your old maps back.`);
    } else {
      setImportErrors(res.errors);
    }
    setPendingImport(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Backup and import"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg ink-card rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
          <h2 className="font-display text-2xl leading-none text-[var(--ink-primary)]">
            Backup & restore
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 bg-[var(--bg-surface)]">
          <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
            Your study maps save automatically on this device. Export a full backup whenever you want a copy for safekeeping.
          </p>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-2.5 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-lg">
              <div className="font-mono tabular-nums text-base font-bold text-[var(--ink-primary)]">
                {workspace.skills.length}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                Skills
              </div>
            </div>
            <div className="p-2.5 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-lg">
              <div className="font-mono tabular-nums text-base font-bold text-[var(--ink-primary)]">
                {workspace.subjects.length}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                Subjects
              </div>
            </div>
            <div className="p-2.5 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-lg">
              <div className="font-mono tabular-nums text-base font-bold text-[var(--ink-primary)]">
                {workspace.resources.length}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                Resources
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExport}
              className="ink-btn-primary inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-bold rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export backup</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="ink-btn inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-bold rounded-lg"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import backup</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleFileChange}
            />
          </div>

          {pendingImport && (
            <div
              role="alertdialog"
              aria-label="Replace your maps?"
              className="p-3 text-xs bg-[var(--accent-amber-soft)] border border-[var(--border-ink)] rounded-lg space-y-2"
            >
              <p className="font-bold text-[var(--ink-primary)]">
                Replace all your maps with “{pendingImport.fileName}”?
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={confirmImport}
                  className="ink-btn-primary h-8 px-3 text-xs font-bold rounded-md"
                >
                  Replace my maps
                </button>
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="h-8 px-3 text-xs font-semibold text-[var(--ink-secondary)]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {confirmingClear && (
            <div
              role="alertdialog"
              aria-label="Clear all maps?"
              className="p-3 text-xs bg-[var(--accent-coral-soft)] border border-[var(--border-ink)] rounded-lg space-y-2"
            >
              <p className="font-bold text-[var(--accent-coral)]">Clear all your maps?</p>
              <p className="text-[var(--ink-primary)]">
                Every map, Skill, Subject and Resource goes. Undo can bring them back until you close Lamca.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmingClear(false);
                    onResetBlank();
                    onClose();
                  }}
                  className="ink-btn h-8 px-3 text-xs font-bold text-[var(--accent-coral)] rounded-md"
                >
                  Clear all maps
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClear(false)}
                  className="h-8 px-3 text-xs font-semibold text-[var(--ink-secondary)]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {importSuccess && (
            <div className="flex items-center gap-2 p-2.5 text-xs font-semibold text-[var(--accent-sage)] bg-[var(--accent-sage-soft)] border border-[var(--border-ink)] rounded-lg">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{importSuccess}</span>
            </div>
          )}

          {importErrors.length > 0 && (
            <div className="p-2.5 text-xs font-semibold text-[var(--accent-coral)] bg-[var(--accent-coral-soft)] border border-[var(--border-ink)] rounded-lg space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>This backup could not be imported</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5">
                {importErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
            {showDataFolderBtn ? (
              <button
                type="button"
                onClick={() => void desktop.showDataFolder()}
                className="ink-btn inline-flex items-center gap-1.5 h-8 px-3 text-xs font-bold rounded-md"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[var(--accent-blue)]" />
                <span>Show data folder</span>
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => {
                setPendingImport(null);
                setConfirmingClear(true);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-bold text-[var(--accent-coral)] hover:bg-[var(--accent-coral-soft)] rounded-md"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear all maps</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
