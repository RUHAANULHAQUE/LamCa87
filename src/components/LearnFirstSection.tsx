import React, { useMemo, useState } from 'react';
import { CheckCircle2, CircleDashed, Plus, Search, X } from 'lucide-react';
import type { LearnFirstLink, TaxonomyTier } from '../types/lamca';
import {
  learnFirstCandidates,
  topicLinks,
  type LearnFirstCandidateStatus,
  type LearnFirstCheck,
  type TopicIndex,
  type TopicLinkRow,
} from '../lib/learnFirst';

interface LearnFirstSectionProps {
  index: TopicIndex;
  links: LearnFirstLink[];
  nodeId: string;
  colorOf: (nodeId: string) => string;
  onAdd: (firstId: string, thenId: string) => LearnFirstCheck;
  onRemove: (linkId: string) => void;
  onOpenTopic: (nodeId: string) => void;
}

const TIER_LABEL: Record<TaxonomyTier, string> = {
  skill: 'Skill',
  subject: 'Subject',
  resource: 'Resource',
};

const REFUSED_LABEL: Record<Exclude<LearnFirstCandidateStatus, 'ok'>, string> = {
  linked: 'Already added',
  inside: 'Same branch',
  loop: 'Would make a loop',
};

const MAX_OPTIONS = 60;

export const LearnFirstSection: React.FC<LearnFirstSectionProps> = ({
  index,
  links,
  nodeId,
  colorOf,
  onAdd,
  onRemove,
  onOpenTopic,
}) => {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const info = useMemo(() => topicLinks(index, links, nodeId), [index, links, nodeId]);
  const candidates = useMemo(
    () => (pickerOpen ? learnFirstCandidates(index, links, nodeId) : null),
    [pickerOpen, index, links, nodeId]
  );

  const options = useMemo(() => {
    if (!candidates) return [];
    const q = query.trim().toLowerCase();
    const matches = [...candidates.entries()]
      .map(([id, status]) => ({ topic: index.topics.get(id)!, status }))
      .filter(({ topic }) => !q || topic.path.toLowerCase().includes(q));
    return [
      ...matches.filter((m) => m.status === 'ok'),
      ...matches.filter((m) => m.status !== 'ok'),
    ];
  }, [candidates, index, query]);

  const allNeeds = [...info.needs, ...info.inherited];
  const waiting = allNeeds.filter((r) => !r.done);
  const thisTopic = index.topics.get(nodeId);

  const closePicker = () => {
    setPickerOpen(false);
    setQuery('');
  };

  const add = (firstId: string) => {
    const result = onAdd(firstId, nodeId);
    if (result.ok) {
      setError(null);
      closePicker();
    } else {
      setError(result.message);
    }
  };

  const where = (row: TopicLinkRow) => {
    const parent = row.topic.parentId ? index.topics.get(row.topic.parentId) : undefined;
    return parent ? `${TIER_LABEL[row.topic.tier]} in ${parent.path}` : TIER_LABEL[row.topic.tier];
  };

  const renderRow = (
    row: TopicLinkRow,
    kind: 'needs' | 'builds-on' | 'inherited',
    note?: string
  ) => (
    <li
      key={`${kind}-${row.link.id}`}
      data-testid={`${kind === 'builds-on' ? 'builds-on' : 'learn-first'}-row-${row.topic.nodeId}`}
      className="flex items-center gap-1"
    >
      <button
        type="button"
        onClick={() => onOpenTopic(row.topic.nodeId)}
        title={`Open ${row.topic.path}`}
        className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 rounded-lg text-left hover:bg-[var(--bg-surface-hover)] transition-colors"
      >
        <span
          className="w-2.5 h-2.5 rounded-full border border-[var(--border-ink)] shrink-0"
          style={{ backgroundColor: colorOf(row.topic.nodeId) }}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-bold text-[var(--ink-primary)] truncate">
            {row.topic.name}
          </span>
          <span className="block text-[11px] text-[var(--ink-muted)] truncate">
            {note ?? where(row)}
          </span>
        </span>
        {kind !== 'builds-on' &&
          (row.done ? (
            <CheckCircle2 className="w-4 h-4 text-[var(--accent-sage)] shrink-0" aria-label="Done" />
          ) : (
            <CircleDashed className="w-4 h-4 text-[var(--accent-amber)] shrink-0" aria-label="Not done yet" />
          ))}
      </button>
      {kind !== 'inherited' && (
        <button
          type="button"
          data-testid={`${kind === 'builds-on' ? 'builds-on' : 'learn-first'}-remove-${row.topic.nodeId}`}
          onClick={() => onRemove(row.link.id)}
          aria-label={
            kind === 'needs'
              ? `Stop learning "${row.topic.name}" first`
              : `Stop "${row.topic.name}" building on this`
          }
          title="Remove this link"
          className="p-1 text-[var(--ink-muted)] hover:text-[var(--accent-coral)] rounded shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </li>
  );

  return (
    <section
      data-testid="learn-first-section"
      aria-label="Learn first"
      className="p-3.5 bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] rounded-xl space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-lg leading-none text-[var(--ink-primary)]">
          Learn first
        </span>
        {allNeeds.length > 0 && (
          <span
            data-testid="learn-first-status"
            className={`text-xs font-bold ${
              waiting.length === 0 ? 'text-[var(--accent-sage)]' : 'text-[var(--accent-amber)]'
            }`}
          >
            {waiting.length === 0
              ? 'Ready to learn'
              : `Waiting on ${waiting.length} ${waiting.length === 1 ? 'topic' : 'topics'}`}
          </span>
        )}
      </div>

      {allNeeds.length === 0 && !pickerOpen && (
        <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
          Pick topics that make {thisTopic ? `“${thisTopic.name}”` : 'this'} easier to understand first.
        </p>
      )}

      {(info.needs.length > 0 || info.inherited.length > 0) && (
        <ul className="space-y-0.5">
          {info.needs.map((row) => renderRow(row, 'needs'))}
          {info.inherited.map((row) =>
            renderRow(row, 'inherited', `Because "${row.via.name}" needs it first`)
          )}
        </ul>
      )}

      {pickerOpen ? (
        <div className="space-y-1.5" data-testid="learn-first-picker">
          <div className="flex items-center gap-1.5 h-9 px-2.5 bg-[var(--bg-surface)] border-[1.5px] border-[var(--border-ink)] rounded-lg">
            <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
            <input
              type="text"
              autoFocus
              data-testid="learn-first-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  closePicker();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  const first = options.find((o) => o.status === 'ok');
                  if (first) add(first.topic.nodeId);
                }
              }}
              placeholder="Find a topic to learn first…"
              aria-label="Find a topic to learn first"
              className="flex-1 min-w-0 bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            <button
              type="button"
              onClick={closePicker}
              aria-label="Close topic list"
              className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <ul className="max-h-56 overflow-y-auto space-y-0.5" aria-label="Topics">
            {options.length === 0 && (
              <li className="px-2 py-1.5 text-xs text-[var(--ink-muted)]">
                {index.ordered.length <= 1
                  ? 'Add more topics to the map first.'
                  : 'No topic matches.'}
              </li>
            )}
            {options.slice(0, MAX_OPTIONS).map(({ topic, status }) => {
              const parent = topic.parentId ? index.topics.get(topic.parentId) : undefined;
              const disabled = status !== 'ok';
              return (
                <li key={topic.nodeId}>
                  <button
                    type="button"
                    disabled={disabled}
                    data-testid={`learn-first-option-${topic.nodeId}`}
                    onClick={() => add(topic.nodeId)}
                    title={disabled ? REFUSED_LABEL[status] : `Learn "${topic.name}" first`}
                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${
                      disabled ? 'opacity-45 cursor-not-allowed' : 'hover:bg-[var(--bg-surface-hover)]'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-[var(--border-ink)] shrink-0"
                      style={{ backgroundColor: colorOf(topic.nodeId) }}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-[var(--ink-primary)] truncate">
                        {topic.name}
                      </span>
                      <span className="block text-[10px] text-[var(--ink-muted)] truncate">
                        {TIER_LABEL[topic.tier]}
                        {parent ? ` in ${parent.path}` : ''}
                      </span>
                    </span>
                    {disabled && (
                      <span className="text-[10px] font-semibold text-[var(--ink-muted)] shrink-0">
                        {REFUSED_LABEL[status]}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <button
          type="button"
          data-testid="learn-first-add-btn"
          onClick={() => {
            setError(null);
            setPickerOpen(true);
          }}
          className="ink-btn inline-flex items-center gap-1.5 h-8 px-3 text-xs font-bold rounded-lg"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Add prerequisite topic</span>
        </button>
      )}

      {error && (
        <p role="alert" className="text-xs font-semibold text-[var(--accent-coral)] leading-relaxed">
          {error}
        </p>
      )}

      {info.buildsOn.length > 0 && (
        <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1">
          <div className="text-xs font-bold text-[var(--ink-secondary)]">Builds on this</div>
          <ul className="space-y-0.5">{info.buildsOn.map((row) => renderRow(row, 'builds-on'))}</ul>
        </div>
      )}
    </section>
  );
};
