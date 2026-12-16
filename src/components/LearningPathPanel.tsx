import React from 'react';
import { CheckCircle2, Route, X } from 'lucide-react';
import type { LearningPathStep } from '../types/lamca';
import type { TopicIndex } from '../lib/learnFirst';
import { joinTopicPath } from '../lib/masteryEngine';

interface LearningPathPanelProps {
  steps: LearningPathStep[];
  index: TopicIndex;
  nextNodeId: string | null;
  doneCount: number;
  totalCount: number;
  hasDockedTimer: boolean;
  onOpenTopic: (nodeId: string) => void;
  onClose: () => void;
}

const MAX_STEPS = 40;

export const LearningPathPanel: React.FC<LearningPathPanelProps> = ({
  steps,
  index,
  nextNodeId,
  doneCount,
  totalCount,
  hasDockedTimer,
  onOpenTopic,
  onClose,
}) => {
  const names = (ids: string[]) => {
    const list = ids.map((id) => index.topics.get(id)?.name ?? 'a topic');
    return list.length <= 2 ? list.join(' and ') : `${list[0]}, ${list[1]} and ${list.length - 2} more`;
  };

  return (
    <section
      data-testid="learning-path-panel"
      aria-label="Study path"
      className="absolute top-14 left-3 z-20 w-80 max-w-[calc(100%-1.5rem)] flex flex-col ink-card rounded-xl overflow-hidden"
      style={{ maxHeight: hasDockedTimer ? 'calc(100% - 13.5rem)' : 'calc(100% - 9.5rem)' }}
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-2 min-w-0">
          <Route className="w-4 h-4 text-[var(--accent-amber)] shrink-0" aria-hidden="true" />
          <h2 className="font-display text-lg leading-none text-[var(--ink-primary)]">Study path</h2>
          <span className="text-[11px] font-mono tabular-nums font-bold text-[var(--ink-muted)]">
            {doneCount}/{totalCount}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close study path"
          className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="overflow-y-auto bg-[var(--bg-surface)]">
        <p className="px-3.5 pt-2.5 pb-1.5 text-xs text-[var(--ink-secondary)] leading-relaxed">
          Suggested order based on your Learn-first links. Nothing is locked — open any topic whenever you like.
        </p>

        {totalCount === 0 ? (
          <p className="px-3.5 py-3 text-xs text-[var(--ink-muted)]">
            Add Resources to see a study path.
          </p>
        ) : steps.length === 0 ? (
          <p className="px-3.5 py-3 flex items-center gap-1.5 text-xs font-bold text-[var(--accent-sage)]">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            Every topic on this map is done!
          </p>
        ) : (
          <ol className="px-2 pb-2.5 space-y-1">
            {steps.slice(0, MAX_STEPS).map((step, i) => {
              const isNext = step.nodeId === nextNodeId;
              return (
                <li key={step.nodeId}>
                  <button
                    type="button"
                    data-testid={`path-step-${step.nodeId}`}
                    onClick={() => onOpenTopic(step.nodeId)}
                    className={`w-full flex items-start gap-2 px-2.5 py-2 rounded-lg text-left transition-colors border ${
                      isNext
                        ? 'bg-[var(--accent-blue-soft)] border-[var(--border-ink)]'
                        : 'border-transparent hover:bg-[var(--bg-surface-soft)]'
                    }`}
                  >
                    <span className="w-5 pt-px text-right text-xs font-mono tabular-nums font-bold text-[var(--ink-muted)] shrink-0">
                      {i + 1}.
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-[var(--ink-primary)] truncate">
                          {step.resource.name}
                        </span>
                        {isNext && (
                          <span className="shrink-0 text-[10px] font-bold uppercase text-[var(--accent-blue)]">
                            · Next
                          </span>
                        )}
                      </span>
                      <span className="block text-[11px] text-[var(--ink-secondary)] truncate">
                        {joinTopicPath(step.skillName, step.subjectName)}
                      </span>
                      {step.state === 'waiting' && (
                        <span className="block text-[11px] font-semibold text-[var(--accent-amber)] truncate">
                          After {names(step.waitingOn)}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
            {steps.length > MAX_STEPS && (
              <li className="px-2.5 py-1 text-xs text-[var(--ink-muted)]">
                And {steps.length - MAX_STEPS} more after these.
              </li>
            )}
          </ol>
        )}
      </div>
    </section>
  );
};
