import React, { useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  Play,
  ArrowRight,
  Undo2,
  Redo2,
  CircleHelp,
  Globe2,
  Sun,
  Moon,
  Boxes,
  FileText,
  CalendarDays,
  Brain,
} from 'lucide-react';
import type {
  ContinueLearningRecommendation,
  GraphSubMode,
  ThemeMode,
  WorkspaceTab,
} from '../types/lamca';
import { joinTopicPath } from '../lib/masteryEngine';
import { IS_MAC } from '../lib/platform';

interface TopBarProps {
  tabs: WorkspaceTab[];
  activeTabId: string;
  subMode: GraphSubMode;
  onChangeSubMode: (mode: GraphSubMode) => void;
  documentCount: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
  continueRec: ContinueLearningRecommendation | null;
  recallEnabled: boolean;
  recallDueCount: number;
  onToggleRecallEnabled: () => void;
  onStartRecall: () => void;
  onSwitchTab: (tabId: string) => void;
  onCreateTab: (name: string) => void;
  onRenameTab: (tabId: string, name: string) => void;
  onDeleteTab: (tabId: string) => void;
  onJumpToContinue: (rec: ContinueLearningRecommendation) => void;
  onResumeContinueTimer: (rec: ContinueLearningRecommendation) => void;
  showAddSkill: boolean;
  onOpenAddSkill: () => void;
  onOpenShare: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  onUndo: () => void;
  onRedo: () => void;
  onOpenTutorial: () => void;
}

const CONTINUE_LABEL: Record<ContinueLearningRecommendation['reason'], string> = {
  resume: 'Continue',
  first: 'Learn first',
  next: 'Up next',
  review: 'Review',
};

const UNDO_KEYS = IS_MAC ? '⌘Z' : 'Ctrl+Z';
const REDO_KEYS = IS_MAC ? '⇧⌘Z' : 'Ctrl+Shift+Z';

export const TopBar: React.FC<TopBarProps> = ({
  tabs,
  activeTabId,
  subMode,
  onChangeSubMode,
  documentCount,
  theme,
  onToggleTheme,
  continueRec,
  recallEnabled,
  recallDueCount,
  onToggleRecallEnabled,
  onStartRecall,
  onSwitchTab,
  onCreateTab,
  onRenameTab,
  onDeleteTab,
  onJumpToContinue,
  onResumeContinueTimer,
  showAddSkill,
  onOpenAddSkill,
  onOpenShare,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  onOpenTutorial,
}) => {
  const [creatingTab, setCreatingTab] = useState(false);
  const [newTabName, setNewTabName] = useState('');
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const handleSubmitNewTab = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTabName.trim()) return;
    onCreateTab(newTabName);
    setNewTabName('');
    setCreatingTab(false);
  };

  const startRename = (tab: WorkspaceTab) => {
    setRenamingTabId(tab.id);
    setRenameDraft(tab.name);
  };

  const continuePath = continueRec
    ? joinTopicPath(continueRec.skill.name, continueRec.subject?.name, continueRec.resource.name)
    : '';

  const commitRename = (tabId: string) => {
    if (renameDraft.trim()) {
      onRenameTab(tabId, renameDraft);
    }
    setRenamingTabId(null);
  };

  const navItems: Array<{ id: GraphSubMode; label: string; icon: React.ReactNode; testId: string }> = [
    {
      id: '3d',
      label: '3D Map',
      icon: <Boxes className="w-4 h-4 shrink-0" aria-hidden="true" />,
      testId: 'mode-3d-btn',
    },
    {
      id: 'documents',
      label: documentCount > 0 ? `Docs (${documentCount})` : 'Docs',
      icon: <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />,
      testId: 'mode-documents-btn',
    },
    {
      id: 'calendar',
      label: 'Calendar',
      icon: <CalendarDays className="w-4 h-4 shrink-0" aria-hidden="true" />,
      testId: 'mode-calendar-btn',
    },
  ];

  return (
    <div className="sticky top-0 z-30 bg-[var(--bg-surface)] border-b-[1.5px] border-[var(--border-ink)]">
      {/* Primary Top Bar (3 balanced zones) */}
      <header className="flex items-center justify-between gap-2 sm:gap-4 px-3 sm:px-5 h-15 border-b border-[var(--border-subtle)]">
        {/* Zone 1: Brand Sketchbook Mark + Undo/Redo */}
        <div className="flex items-center gap-3 min-w-0 shrink-0">
          <button
            type="button"
            onClick={() => onChangeSubMode('3d')}
            className="flex flex-col items-start text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] rounded px-1"
          >
            <span className="font-display text-[26px] leading-none text-[var(--ink-primary)] tracking-wide">
              Lamca
            </span>
            <svg
              width="58"
              height="6"
              viewBox="0 0 58 6"
              fill="none"
              aria-hidden="true"
              className="text-[var(--accent-amber)] -mt-0.5"
            >
              <path
                d="M1.5 4.2C14 1.4 38 1.2 56.5 3.6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <div className="hidden sm:inline-flex items-center gap-1" role="group" aria-label="Undo and redo">
            <button
              type="button"
              data-testid="topbar-undo-btn"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label={undoLabel ? `Undo: ${undoLabel}` : 'Nothing to undo'}
              title={undoLabel ? `Undo: ${undoLabel} (${UNDO_KEYS})` : 'Nothing to undo'}
              className="inline-flex items-center gap-1.5 h-9 px-2.5 text-[13px] font-semibold text-[var(--ink-primary)] rounded-lg border border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface-soft)] disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)]"
            >
              <Undo2 className="w-4 h-4" aria-hidden="true" />
              <span className="hidden lg:inline">Undo</span>
            </button>
            <button
              type="button"
              data-testid="topbar-redo-btn"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label={redoLabel ? `Redo: ${redoLabel}` : 'Nothing to redo'}
              title={redoLabel ? `Redo: ${redoLabel} (${REDO_KEYS})` : 'Nothing to redo'}
              className="inline-flex items-center gap-1.5 h-9 px-2.5 text-[13px] font-semibold text-[var(--ink-primary)] rounded-lg border border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface-soft)] disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)]"
            >
              <Redo2 className="w-4 h-4" aria-hidden="true" />
              <span className="hidden lg:inline">Redo</span>
            </button>
          </div>
        </div>

        {/* Zone 2: Prominent Primary Mode Switcher (3D Map | Docs | Calendar) */}
        <nav
          aria-label="Views"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] shrink-0"
        >
          {navItems.map((item) => {
            const active = subMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                aria-pressed={active}
                onClick={() => onChangeSubMode(item.id)}
                className={`inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 text-[13.5px] font-semibold rounded-lg whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[1.5px] border-[var(--border-ink)] shadow-[var(--shadow-ink-soft)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface-hover)] border-[1.5px] border-transparent'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 24h Recall + Community Maps + Theme Toggle + Help + Add Skill */}
        <div className="flex items-center gap-2 shrink-0">
          {/* 24-Hour Recall Toggle + Due Badge */}
          <div
            data-testid="topbar-recall-group"
            className="inline-flex items-center rounded-lg border-[1.5px] border-[var(--border-ink)] bg-[var(--bg-surface-soft)] p-0.5 shrink-0"
          >
            <button
              type="button"
              role="switch"
              aria-checked={recallEnabled}
              data-testid="topbar-recall-toggle"
              onClick={onToggleRecallEnabled}
              title={
                recallEnabled
                  ? '24-hour Recall is ON (click to turn off)'
                  : '24-hour Recall is OFF (click to turn on)'
              }
              className={`inline-flex items-center gap-1 h-8 px-2 text-[13px] font-bold rounded-md transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] ${
                recallEnabled
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border border-[var(--border-subtle)]'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
              }`}
            >
              <Brain
                className={`w-3.5 h-3.5 shrink-0 ${
                  recallEnabled ? 'text-[var(--accent-amber)]' : 'text-[var(--ink-muted)]'
                }`}
                aria-hidden="true"
              />
              <span className="hidden lg:inline">24h Recall</span>
              <span
                className={`text-[11px] uppercase px-1 rounded ${
                  recallEnabled
                    ? 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]'
                    : 'bg-[var(--bg-surface-hover)] text-[var(--ink-muted)]'
                }`}
              >
                {recallEnabled ? 'On' : 'Off'}
              </span>
            </button>

            {recallEnabled && (
              <button
                type="button"
                data-testid="topbar-start-recall-btn"
                onClick={onStartRecall}
                title={
                  recallDueCount > 0
                    ? `Start 24-hour Recall (${recallDueCount} due)`
                    : 'Open 24-hour Recall queue'
                }
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 ml-0.5 text-[13px] font-bold rounded-md whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)] ${
                  recallDueCount > 0
                    ? 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber)] hover:brightness-95'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                <span>{recallDueCount > 0 ? `Start Recall (${recallDueCount})` : 'Recall'}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            data-testid="topbar-share-btn"
            onClick={onOpenShare}
            title="Browse Online Community Map Hub, publish your map, or import a .lamca-map.json file"
            className="ink-btn inline-flex items-center gap-1.5 h-9.5 px-3 text-[14px] font-semibold rounded-lg whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)]"
          >
            <Globe2 className="w-4 h-4 text-[var(--accent-blue)]" aria-hidden="true" />
            <span>Maps Hub</span>
          </button>

          <button
            type="button"
            data-testid="topbar-theme-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'paper' ? 'Switch to Dark Sketchbook theme' : 'Switch to Warm Paper theme'}
            title={theme === 'paper' ? 'Switch to Dark Sketchbook' : 'Switch to Warm Paper'}
            className="inline-flex items-center gap-1.5 h-9.5 px-2.5 text-[13px] font-semibold text-[var(--ink-primary)] bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-subtle)] hover:border-[var(--border-ink)] rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)]"
          >
            {theme === 'paper' ? (
              <>
                <Moon className="w-4 h-4 text-[var(--ink-primary)]" aria-hidden="true" />
                <span className="hidden xl:inline">Sketchbook</span>
              </>
            ) : (
              <>
                <Sun className="w-4 h-4 text-[var(--accent-amber)]" aria-hidden="true" />
                <span className="hidden xl:inline">Paper</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="topbar-help-btn"
            onClick={onOpenTutorial}
            aria-label="How Lamca works"
            title="How Lamca works"
            className="inline-flex items-center justify-center h-9.5 w-9.5 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-subtle)] hover:border-[var(--border-ink)] rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)]"
          >
            <CircleHelp className="w-4.5 h-4.5" aria-hidden="true" />
          </button>

          {showAddSkill && (
            <button
              type="button"
              data-testid="topbar-add-skill-btn"
              onClick={onOpenAddSkill}
              className="ink-btn-primary inline-flex items-center gap-1.5 h-9.5 px-3.5 text-[13.5px] font-bold rounded-lg whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-blue)]"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
              <span className="hidden sm:inline">Add Skill</span>
            </button>
          )}
        </div>
      </header>

      {/* Secondary Strip: Map Tabs + Quiet Continue Learning & Weekly Study Link */}
      <div className="flex items-center justify-between gap-3 px-3 sm:px-5 h-11 bg-[var(--bg-surface-soft)]">
        <div
          role="tablist"
          aria-label="Your study maps"
          className="flex items-center gap-1.5 flex-1 min-w-0 overflow-x-auto"
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const isRenaming = renamingTabId === tab.id;

            if (isRenaming) {
              return (
                <form
                  key={tab.id}
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitRename(tab.id);
                  }}
                  className="flex items-center gap-1 px-2 py-0.5 bg-[var(--bg-surface)] border-[1.5px] border-[var(--accent-blue)] rounded-md shrink-0"
                >
                  <input
                    type="text"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    aria-label={`Rename map ${tab.name}`}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setRenamingTabId(null);
                    }}
                    className="w-36 bg-transparent text-[13px] font-medium text-[var(--ink-primary)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Save map name"
                    className="p-0.5 text-[var(--accent-sage)] hover:opacity-80"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenamingTabId(null)}
                    aria-label="Cancel rename"
                    className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </form>
              );
            }

            return (
              <div
                key={tab.id}
                className={`group flex items-center gap-1.5 rounded-md px-3 h-8 text-[13px] transition-colors shrink-0 ${
                  isActive
                    ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[1.5px] border-[var(--border-ink)] font-semibold'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface-hover)] border border-transparent font-medium'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onSwitchTab(tab.id)}
                  onDoubleClick={() => startRename(tab)}
                  className="whitespace-nowrap focus-visible:outline-none"
                >
                  {tab.name}
                </button>
                {isActive && (
                  <div className="flex items-center gap-0.5 ml-1 pl-1.5 border-l border-[var(--border-subtle)]">
                    <button
                      type="button"
                      onClick={() => startRename(tab)}
                      aria-label={`Rename map "${tab.name}"`}
                      className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {tabs.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteTab(tab.id)}
                        aria-label={`Delete map "${tab.name}"`}
                        className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--accent-coral)] transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {creatingTab ? (
            <form
              onSubmit={handleSubmitNewTab}
              className="flex items-center gap-1 px-2 py-0.5 bg-[var(--bg-surface)] border-[1.5px] border-[var(--accent-blue)] rounded-md shrink-0"
            >
              <input
                type="text"
                value={newTabName}
                onChange={(e) => setNewTabName(e.target.value)}
                placeholder="New map name..."
                aria-label="New map name"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setCreatingTab(false);
                    setNewTabName('');
                  }
                }}
                className="w-40 bg-transparent text-[13px] text-[var(--ink-primary)] placeholder-[var(--ink-muted)] focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Confirm new tab"
                className="p-0.5 text-[var(--accent-sage)]"
              >
                <Check className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingTab(false);
                  setNewTabName('');
                }}
                aria-label="Cancel new tab"
                className="p-0.5 text-[var(--ink-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingTab(true)}
              aria-label="Add a map"
              className="inline-flex items-center gap-1 h-8 px-2.5 text-[13px] font-semibold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface-hover)] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New map</span>
            </button>
          )}
        </div>

        {/* Right Side: Continue Learning & This Week Shortcut */}
        <div className="hidden md:flex items-center gap-3 shrink-0">
          {continueRec && (
            <div
              data-testid="continue-learning-shortcut"
              className="flex items-center gap-1.5 min-w-0 max-w-md bg-[var(--bg-surface)] border-[1.5px] border-[var(--border-ink)] rounded-lg p-0.5 pl-2.5"
            >
              <button
                type="button"
                data-testid="continue-learning-btn"
                onClick={() => onJumpToContinue(continueRec)}
                className="flex items-center gap-1.5 min-w-0 text-left text-[13px] text-[var(--ink-primary)] hover:text-[var(--accent-blue)] pr-1"
                title={
                  continueRec.reason === 'first' && continueRec.forName
                    ? `Learn this before "${continueRec.forName}": ${continuePath}`
                    : continuePath
                }
              >
                <span
                  className={`font-display text-[14px] leading-none shrink-0 ${
                    continueRec.reason === 'first'
                      ? 'text-[var(--accent-amber)]'
                      : 'text-[var(--accent-blue)]'
                  }`}
                >
                  {CONTINUE_LABEL[continueRec.reason]}:
                </span>
                <span className="truncate font-semibold underline decoration-[var(--border-subtle)] underline-offset-2">
                  {continueRec.resource.name}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
              </button>
              <button
                type="button"
                data-testid="continue-learning-play-btn"
                onClick={() => onResumeContinueTimer(continueRec)}
                aria-label={`Start timer for ${continueRec.resource.name}`}
                title="Start the study timer on this Resource"
                className="inline-flex items-center gap-1 h-7 px-2.5 text-[12px] font-bold bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] border border-[var(--border-ink)] hover:brightness-95 rounded-md shrink-0"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>
                  {continueRec.resource.status === 'not_started' &&
                  continueRec.resource.timeSpentMinutes === 0
                    ? 'Start'
                    : 'Resume'}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
