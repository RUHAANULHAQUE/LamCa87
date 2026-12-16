import React, { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';

interface AddSkillModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: { name: string; firstResourceName?: string }) => void;
}

export const AddSkillModal: React.FC<AddSkillModalProps> = ({ open, onClose, onCreate }) => {
  const [skillName, setSkillName] = useState('');
  const [resourceName, setResourceName] = useState('');

  useEffect(() => {
    if (!open) {
      setSkillName('');
      setResourceName('');
      return;
    }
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!skillName.trim()) return;
    onCreate({
      name: skillName,
      firstResourceName: resourceName,
    });
    setSkillName('');
    setResourceName('');
    onClose();
  };

  return (
    <div
      data-testid="add-skill-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Add Skill"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md ink-card rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
          <h2 className="font-display text-2xl leading-none text-[var(--ink-primary)]">Add a Skill</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4 bg-[var(--bg-surface)]">
          <div>
            <label
              htmlFor="modal-skill-name"
              className="block text-xs font-bold text-[var(--ink-primary)] mb-1"
            >
              Skill name <span className="text-[var(--accent-coral)]">*</span>
            </label>
            <input
              id="modal-skill-name"
              data-testid="modal-skill-name-input"
              type="text"
              autoFocus
              required
              value={skillName}
              onChange={(e) => setSkillName(e.target.value)}
              placeholder="e.g. Spanish, Statistics, Drawing"
              className="w-full h-10 px-3 text-sm bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="modal-resource-name"
              className="block text-xs font-bold text-[var(--ink-secondary)] mb-1"
            >
              First Resource (optional)
            </label>
            <input
              id="modal-resource-name"
              type="text"
              value={resourceName}
              onChange={(e) => setResourceName(e.target.value)}
              placeholder="e.g. Grammar workbook, chapter 3"
              className="w-full h-9 px-3 text-xs bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] focus:border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3 text-xs font-semibold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="modal-add-skill-submit"
              className="ink-btn-primary inline-flex items-center gap-1.5 h-9 px-4 text-xs font-bold rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create Skill</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
