import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CheckCircle2, Download, Pencil, Plus, Trash2, X } from 'lucide-react';
import type {
  GraphNode,
  ResourceNodeRecord,
  SkillNodeRecord,
  SubjectNodeRecord,
  TaxonomyTier,
} from '../types/lamca';
import { exportResourceToMarkdown, formatDuration, joinTopicPath } from '../lib/masteryEngine';
import { makeSkillNodeId, makeSubjectNodeId } from '../lib/nodeIds';
import { parseNameList } from '../lib/nameList';

const TIER_LABEL: Record<TaxonomyTier, string> = {
  skill: 'Skill',
  subject: 'Subject',
  resource: 'Resource',
};

interface TopicPanelProps {
  node: GraphNode;
  resource: ResourceNodeRecord | null;
  nodeById: Map<string, GraphNode>;
  skills: SkillNodeRecord[];
  subjects: SubjectNodeRecord[];
  weekMinutes: number;
  learnFirst?: React.ReactNode;
  onSelect: (nodeId: string | null) => void;
  onFocus: (nodeId: string) => void;
  onClose: () => void;
  onRenameSkill: (skillId: string, name: string) => void;
  onRenameSubject: (subjectId: string, name: string) => void;
  onRenameResource: (resourceId: string, name: string) => void;
  onDeleteSkill: (skillId: string) => void;
  onDeleteSubject: (subjectId: string) => void;
  onDeleteResource: (resourceId: string) => void;
  onMoveSubject: (subjectId: string, newSkillId: string) => void;
  onMoveResource: (resourceId: string, parentNodeId: string) => void;
  onCreateSubjects: (skillId: string, names: string[]) => { nodeIds: string[] } | null;
  onCreateResources: (parentNodeId: string, names: string[]) => { nodeIds: string[] } | null;
  children?: React.ReactNode;
}

export const TopicPanel: React.FC<TopicPanelProps> = ({
  node,
  resource,
  nodeById,
  skills,
  subjects,
  weekMinutes,
  learnFirst,
  onSelect,
  onFocus,
  onClose,
  onRenameSkill,
  onRenameSubject,
  onRenameResource,
  onDeleteSkill,
  onDeleteSubject,
  onDeleteResource,
  onMoveSubject,
  onMoveResource,
  onCreateSubjects,
  onCreateResources,
  children,
}) => {
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [newChildNames, setNewChildNames] = useState('');
  const [addKind, setAddKind] = useState<'resource' | 'subject'>('resource');

  useEffect(() => {
    setIsRenaming(false);
    setRenameDraft(node.label);
    setNewChildNames('');
    setAddKind('resource');
  }, [node.id]);

  const resourcePlaces = useMemo(
    () =>
      skills.flatMap((sk) => [
        { nodeId: makeSkillNodeId(sk.id), label: sk.name },
        ...subjects
          .filter((sub) => sub.skillId === sk.id)
          .map((sub) => ({ nodeId: makeSubjectNodeId(sub.id), label: `${sk.name} / ${sub.name}` })),
      ]),
    [skills, subjects]
  );

  const childNodes = useMemo(
    () => node.childIds.map((cid) => nodeById.get(cid)).filter((n): n is GraphNode => Boolean(n)),
    [node, nodeById]
  );

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameDraft.trim()) return;
    if (node.tier === 'skill') {
      onRenameSkill(node.entityId, renameDraft);
    } else if (node.tier === 'subject') {
      onRenameSubject(node.entityId, renameDraft);
    } else {
      onRenameResource(node.entityId, renameDraft);
    }
    setIsRenaming(false);
  };

  const namesToAdd = parseNameList(newChildNames);

  const handleAddChildSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (namesToAdd.length === 0 || node.tier === 'resource') return;
    const created =
      node.tier === 'skill' && addKind === 'subject'
        ? onCreateSubjects(node.entityId, namesToAdd)
        : onCreateResources(node.id, namesToAdd);
    if (!created) return;
    setNewChildNames('');
    if (created.nodeIds.length === 1) {
      onSelect(created.nodeIds[0]);
      onFocus(created.nodeIds[0]);
    }
  };

  const handleExportResourceMd = () => {
    if (!resource) return;
    const md = exportResourceToMarkdown(resource, node.skillName, node.subjectName ?? null);
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    let slug = resource.name
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
    if (!slug) slug = 'resource';
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(slug)) {
      slug = `note-${slug}`;
    }
    a.download = `${slug}.md`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <aside
      data-testid="node-inspector"
      aria-label={`${TIER_LABEL[node.tier]} Inspector`}
      className="w-full sm:w-[400px] shrink-0 h-full bg-[var(--bg-surface)] border-l-[1.5px] border-[var(--border-ink)] flex flex-col overflow-hidden z-20"
    >
      {/* Inspector Header */}
      <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-3 h-3 rounded-full border border-[var(--border-ink)] shrink-0"
              style={{ backgroundColor: node.color }}
            />
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
              {TIER_LABEL[node.tier]}
            </span>
            {node.parentId && (
              <button
                type="button"
                onClick={() => {
                  onSelect(node.parentId);
                  onFocus(node.parentId!);
                }}
                className="ink-link text-xs font-bold text-[var(--accent-blue)] truncate"
              >
                ↑{' '}
                {node.tier === 'resource'
                  ? joinTopicPath(node.skillName, node.subjectName)
                  : nodeById.get(node.parentId)?.label}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setIsRenaming((v) => !v);
                setRenameDraft(node.label);
              }}
              title="Rename"
              aria-label="Rename topic"
              className="p-1.5 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] rounded-md hover:bg-[var(--bg-surface-soft)]"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            {resource && (
              <button
                type="button"
                onClick={handleExportResourceMd}
                title="Export Markdown notes"
                aria-label="Export Resource Markdown"
                className="p-1.5 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] rounded-md hover:bg-[var(--bg-surface-soft)]"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              data-testid="inspector-delete-btn"
              onClick={() => {
                const id = node.entityId;
                const tier = node.tier;
                onSelect(null);
                if (tier === 'skill') onDeleteSkill(id);
                else if (tier === 'subject') onDeleteSubject(id);
                else onDeleteResource(id);
              }}
              title={`Delete ${TIER_LABEL[node.tier]}`}
              aria-label={`Delete ${TIER_LABEL[node.tier]}`}
              className="p-1.5 text-[var(--ink-secondary)] hover:text-[var(--accent-coral)] rounded-md hover:bg-[var(--bg-surface-soft)]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close inspector"
              className="p-1.5 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] rounded-md hover:bg-[var(--bg-surface-soft)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {isRenaming ? (
          <form onSubmit={handleRenameSubmit} className="flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              className="flex-1 h-9 px-2.5 text-sm font-semibold bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--accent-blue)] rounded-md text-[var(--ink-primary)] focus:outline-none"
            />
            <button
              type="submit"
              className="ink-btn-primary h-9 px-3 text-xs font-bold rounded-md"
            >
              Save
            </button>
          </form>
        ) : (
          <h2
            data-testid="inspector-node-title"
            className="font-display text-2xl text-[var(--ink-primary)] leading-tight"
          >
            {node.label}
          </h2>
        )}

        {/* Move Parent Controls */}
        {node.tier === 'subject' && skills.length > 1 && (
          <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)] min-w-0">
            <span className="font-semibold shrink-0">Skill:</span>
            <select
              aria-label="Move Subject to Skill"
              value={node.skillId}
              onChange={(e) => onMoveSubject(node.entityId, e.target.value)}
              className="flex-1 min-w-0 h-8 px-2 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-md text-xs font-semibold text-[var(--ink-primary)] truncate"
            >
              {skills.map((sk) => (
                <option key={sk.id} value={sk.id}>
                  {sk.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {node.tier === 'resource' && node.parentId && resourcePlaces.length > 1 && (
          <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)] min-w-0">
            <span className="font-semibold shrink-0">In:</span>
            <select
              aria-label="Move Resource"
              value={node.parentId}
              onChange={(e) => onMoveResource(node.entityId, e.target.value)}
              className="flex-1 min-w-0 h-8 px-2 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-md text-xs font-semibold text-[var(--ink-primary)] truncate"
            >
              {resourcePlaces.map((place) => (
                <option key={place.nodeId} value={place.nodeId}>
                  {place.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {node.tier === 'resource' ? (
          children
        ) : (
          <>
            {/* Rolled-Up Study Summary */}
            <div className="grid grid-cols-3 gap-2">
              <div className="p-2.5 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-lg">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                  Studied
                </div>
                <div
                  data-testid="inspector-time-spent"
                  className="font-mono tabular-nums text-sm font-bold text-[var(--ink-primary)] mt-0.5"
                >
                  {formatDuration(node.totalMinutes)}
                </div>
              </div>
              <div className="p-2.5 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-lg">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                  This Week
                </div>
                <div className="font-mono tabular-nums text-sm font-bold text-[var(--ink-primary)] mt-0.5">
                  {formatDuration(weekMinutes)}
                </div>
              </div>
              <div className="p-2.5 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-lg">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                  Done
                </div>
                <div className="font-mono tabular-nums text-sm font-bold text-[var(--ink-primary)] mt-0.5">
                  {node.completedResources}/{node.totalResources}
                </div>
              </div>
            </div>

            {learnFirst}

            {/* Add Children */}
            <form onSubmit={handleAddChildSubmit} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="inspector-add-child"
                  className="block font-display text-lg leading-none text-[var(--ink-primary)]"
                >
                  {addKind === 'subject' ? 'Add Subjects' : 'Add Resources'}
                </label>
                {node.tier === 'skill' && (
                  <button
                    type="button"
                    data-testid="inspector-add-kind-btn"
                    onClick={() => setAddKind((k) => (k === 'resource' ? 'subject' : 'resource'))}
                    className="ink-link text-xs font-bold text-[var(--accent-blue)]"
                  >
                    {addKind === 'resource' ? 'Add Subjects instead' : 'Add Resources instead'}
                  </button>
                )}
              </div>
              <div className="flex items-start gap-2">
                <textarea
                  id="inspector-add-child"
                  data-testid="inspector-add-child-input"
                  rows={Math.min(6, newChildNames.split('\n').length)}
                  value={newChildNames}
                  onChange={(e) => setNewChildNames(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder={
                    addKind === 'subject'
                      ? 'Subject name, or paste a list'
                      : 'Book, video, topic… or paste a list'
                  }
                  className="flex-1 min-w-0 px-2.5 py-2 text-xs leading-5 bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none resize-none"
                />
                <button
                  type="submit"
                  data-testid="inspector-add-child-btn"
                  className="ink-btn-primary inline-flex items-center gap-1 h-9 px-3 text-xs font-bold rounded-lg shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{namesToAdd.length > 1 ? `Add ${namesToAdd.length}` : 'Add'}</span>
                </button>
              </div>
              <p className="text-[11px] text-[var(--ink-muted)]">
                One name per line · Shift+Enter for a new line.
              </p>
            </form>

            {/* Child Nodes List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-[var(--ink-secondary)]">
                <span>
                  {node.tier === 'skill'
                    ? `Inside (${childNodes.length})`
                    : `Resources (${childNodes.length})`}
                </span>
              </div>

              {childNodes.length === 0 ? (
                <div className="p-3.5 text-xs text-[var(--ink-muted)] bg-[var(--bg-surface-soft)] border border-dashed border-[var(--border-subtle)] rounded-lg">
                  Nothing here yet. Add a Resource above to start.
                </div>
              ) : (
                <div data-testid="inspector-child-list" className="space-y-1.5">
                  {childNodes.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() => {
                        onSelect(child.id);
                        onFocus(child.id);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2.5 bg-[var(--bg-surface-soft)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--border-ink)] rounded-lg text-left transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-[var(--border-ink)] shrink-0"
                          style={{ backgroundColor: child.color }}
                        />
                        <span className="text-xs font-bold text-[var(--ink-primary)] truncate">
                          {child.label}
                        </span>
                        {child.tier === 'subject' && (
                          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                            Subject
                          </span>
                        )}
                        {child.status === 'completed' && (
                          <CheckCircle2 className="w-4 h-4 text-[var(--accent-sage)] shrink-0" />
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-xs font-semibold text-[var(--ink-secondary)]">
                        <span>{formatDuration(child.totalMinutes)}</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
