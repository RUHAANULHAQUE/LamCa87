import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  FileText,
  Network,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { IS_MAC } from '../lib/platform';

interface TutorialStep {
  icon: React.ReactNode;
  title: string;
  body: string[];
}

const STEPS: TutorialStep[] = [
  {
    icon: <Sparkles className="w-5 h-5" aria-hidden="true" />,
    title: 'Welcome to your Lamca sketchbook',
    body: [
      'Lamca is a calm, offline desktop study notebook designed for students who feel overwhelmed by messy folders and endless tabs.',
      'Everything stays right on your own device — no accounts, no noise, and you can switch between Warm Paper and Dark Sketchbook anytime.',
    ],
  },
  {
    icon: <Network className="w-5 h-5" aria-hidden="true" />,
    title: 'Sketch your 3D study map',
    body: [
      'Add a Skill you want to learn, attach Resources (lectures, chapters, videos), and optionally group them into Subjects.',
      'Click any bold paper tag to open your notes, sketch diagrams, attach PDFs, or link what should be learned first. Drag to orbit and scroll to zoom.',
    ],
  },
  {
    icon: <FileText className="w-5 h-5" aria-hidden="true" />,
    title: 'Search across every PDF page',
    body: [
      'Open PDF Search in the top bar to search any keyword across all attached PDFs and see a 3-column match graph linking your query, matching files, and exact pages.',
      'Click any matched page to open the 2-page Open-Book PDF Reader with side-by-side Notebook Notes and quote stamping.',
    ],
  },
  {
    icon: <CalendarDays className="w-5 h-5" aria-hidden="true" />,
    title: 'Draw to mark your Study Calendar',
    body: [
      'Open Calendar and click any day to pop open the sketchbook draw pad — draw a check, star, or doodle to mark a study session, with optional minutes and a short note.',
      'Click any marked day to see your drawings and hit Resume to jump straight back to the exact PDF page or web link where you left off.',
    ],
  },
  {
    icon: <Share2 className="w-5 h-5" aria-hidden="true" />,
    title: 'Share maps offline & undo mistakes',
    body: [
      'Click Map Packs at the top to export one portable .lamca-map.json file packing your topics, notes, sketches, links, and attached PDFs — while keeping personal study logs private.',
      `Made a mistake? Your last 10 edits can be undone anytime with ${IS_MAC ? '⌘Z' : 'Ctrl+Z'}.`,
    ],
  },
];

interface TutorialModalProps {
  open: boolean;
  onClose: () => void;
}

export const TutorialModal: React.FC<TutorialModalProps> = ({ open, onClose }) => {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (open) setStepIndex(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowRight') {
        setStepIndex((i) => Math.min(STEPS.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setStepIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const index = Math.min(stepIndex, STEPS.length - 1);
  const step = STEPS[index];
  const isFirst = index === 0;
  const isLast = index === STEPS.length - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-title"
      data-testid="tutorial-modal"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md ink-card rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 pt-4 bg-[var(--bg-surface)]">
          <span
            data-testid="tutorial-step-count"
            className="text-xs font-mono font-bold text-[var(--ink-muted)]"
          >
            {index + 1} / {STEPS.length}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tutorial"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 pb-5 space-y-3 min-h-[220px] bg-[var(--bg-surface)]">
          <div className="w-11 h-11 rounded-xl bg-[var(--accent-blue-soft)] border-[1.5px] border-[var(--border-ink)] text-[var(--accent-blue)] flex items-center justify-center">
            {step.icon}
          </div>
          <h2 id="tutorial-title" className="font-display text-2xl leading-tight text-[var(--ink-primary)]">
            {step.title}
          </h2>
          {step.body.map((paragraph) => (
            <p key={paragraph} className="text-sm text-[var(--ink-secondary)] leading-relaxed">
              {paragraph}
            </p>
          ))}
        </div>

        <div className="flex items-center justify-between gap-3 px-5 py-3 bg-[var(--bg-surface-soft)] border-t border-[var(--border-subtle)]">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {STEPS.map((_, i) => (
              <span
                key={i}
                className={`h-2 rounded-full transition-all ${
                  i === index
                    ? 'w-5 bg-[var(--accent-blue)]'
                    : 'w-2 bg-[var(--border-subtle)]'
                }`}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {isFirst ? (
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3 text-xs font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              >
                Skip
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((i) => i - 1)}
                className="ink-btn inline-flex items-center gap-1 h-9 px-3 text-xs font-bold rounded-lg"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Back</span>
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                data-testid="tutorial-finish-btn"
                onClick={onClose}
                className="ink-btn-primary h-9 px-4 text-xs font-bold rounded-lg"
              >
                Start studying
              </button>
            ) : (
              <button
                type="button"
                data-testid="tutorial-next-btn"
                onClick={() => setStepIndex((i) => i + 1)}
                className="ink-btn-primary inline-flex items-center gap-1 h-9 px-4 text-xs font-bold rounded-lg"
              >
                <span>Next</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
