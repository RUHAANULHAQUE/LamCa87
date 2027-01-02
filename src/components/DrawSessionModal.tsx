import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Highlighter, PenTool, Trash2, Undo2, X } from 'lucide-react';
import type {
  ResourceNodeRecord,
  SketchPoint,
  SketchStroke,
  SketchTool,
  ThemeMode,
} from '../types/lamca';
import { drawStrokesOnCanvas, INK_SWATCHES } from '../lib/sketchRender';
import { formatCalendarDayHeading } from '../lib/studyCalendar';

interface DrawSessionModalProps {
  open: boolean;
  dateKey: string;
  theme: ThemeMode;
  resources: ResourceNodeRecord[];
  defaultResourceId?: string;
  onClose: () => void;
  onSave: (payload: {
    dateKey: string;
    resourceId: string;
    durationMinutes: number;
    note: string;
    sketchMark: SketchStroke[];
  }) => void;
}

const WIDTH_OPTIONS = [
  { label: 'Fine', value: 2.5 },
  { label: 'Medium', value: 4.5 },
  { label: 'Bold', value: 7.5 },
];

const QUICK_MINUTES = [0, 15, 30, 45, 60];

export const DrawSessionModal: React.FC<DrawSessionModalProps> = ({
  open,
  dateKey,
  theme,
  resources,
  defaultResourceId,
  onClose,
  onSave,
}) => {
  const [strokes, setStrokes] = useState<SketchStroke[]>([]);
  const [tool, setTool] = useState<SketchTool>('pen');
  const [colorKey, setColorKey] = useState<string>('blue');
  const [strokeWidth, setStrokeWidth] = useState<number>(4.5);
  const [resourceId, setResourceId] = useState<string>(defaultResourceId ?? resources[0]?.id ?? '');
  const [minutesInput, setMinutesInput] = useState<string>('0');
  const [note, setNote] = useState<string>('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<SketchStroke | null>(null);
  const strokesRef = useRef<SketchStroke[]>(strokes);
  strokesRef.current = strokes;

  useEffect(() => {
    if (!open) return;
    setStrokes([]);
    activeStrokeRef.current = null;
    setTool('pen');
    setColorKey('blue');
    setStrokeWidth(4.5);
    setMinutesInput('0');
    setNote('');
    setResourceId((prev) => {
      if (defaultResourceId && resources.some((r) => r.id === defaultResourceId)) {
        return defaultResourceId;
      }
      if (prev && resources.some((r) => r.id === prev)) return prev;
      return resources[0]?.id ?? '';
    });
  }, [open, dateKey, defaultResourceId, resources]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  const redraw = useCallback(
    (extra?: SketchStroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      const all = extra ? [...strokesRef.current, extra] : strokesRef.current;
      drawStrokesOnCanvas(ctx, all, rect.width, rect.height, theme, 420);
      ctx.restore();
    },
    [theme]
  );

  useEffect(() => {
    if (!open) return;
    redraw(activeStrokeRef.current);
  }, [open, strokes, theme, redraw]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => redraw(activeStrokeRef.current));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [open, redraw]);

  if (!open) return null;

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): SketchPoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedPoint(e);
    const stroke: SketchStroke = {
      id: `cmk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tool,
      color: colorKey,
      width: strokeWidth,
      points: [pt],
    };
    activeStrokeRef.current = stroke;
    redraw(stroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeStrokeRef.current;
    if (!active) return;
    const pt = getNormalizedPoint(e);
    const last = active.points[active.points.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.004) return;
    if (active.points.length < 800) {
      active.points.push(pt);
    }
    redraw(active);
  };

  const finishStroke = () => {
    const active = activeStrokeRef.current;
    if (!active) return;
    activeStrokeRef.current = null;
    if (active.points.length > 0) {
      setStrokes((prev) => [...prev, active]);
    }
  };

  const parsedMinutes = Math.max(0, Math.min(600, Math.round(Number(minutesInput) || 0)));
  const canSave = Boolean(resourceId) && (strokes.length > 0 || parsedMinutes > 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    onSave({
      dateKey,
      resourceId,
      durationMinutes: parsedMinutes,
      note: note.trim(),
      sketchMark: strokes,
    });
    onClose();
  };

  return (
    <div
      data-testid="draw-session-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Draw study mark for ${formatCalendarDayHeading(dateKey)}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg ink-card rounded-2xl overflow-hidden bg-[var(--bg-surface)] flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-blue)]">
              Draw to Mark Study Session
            </div>
            <h2 className="font-display text-2xl leading-none text-[var(--ink-primary)] mt-0.5 truncate">
              {formatCalendarDayHeading(dateKey)}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close draw pad"
            className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5 overflow-y-auto">
          {/* Drawing Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setTool('pen')}
                aria-pressed={tool === 'pen'}
                className={`h-8 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 border transition-colors ${
                  tool === 'pen'
                    ? 'bg-[var(--accent-blue-soft)] text-[var(--accent-blue)] border-[var(--border-ink)]'
                    : 'bg-[var(--bg-surface-soft)] text-[var(--ink-secondary)] border-[var(--border-subtle)]'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Pen</span>
              </button>
              <button
                type="button"
                onClick={() => setTool('highlighter')}
                aria-pressed={tool === 'highlighter'}
                className={`h-8 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 border transition-colors ${
                  tool === 'highlighter'
                    ? 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber)] border-[var(--border-ink)]'
                    : 'bg-[var(--bg-surface-soft)] text-[var(--ink-secondary)] border-[var(--border-subtle)]'
                }`}
              >
                <Highlighter className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Highlight</span>
              </button>
            </div>

            {/* Ink Swatches */}
            <div className="flex items-center gap-1.5" role="group" aria-label="Ink color">
              {INK_SWATCHES.map((sw) => {
                const swatchColor = theme === 'sketchbook' ? sw.sketchColor : sw.paperColor;
                const active = colorKey === sw.key;
                return (
                  <button
                    key={sw.key}
                    type="button"
                    onClick={() => setColorKey(sw.key)}
                    aria-label={sw.label}
                    aria-pressed={active}
                    className={`w-6 h-6 rounded-full border-2 transition-transform ${
                      active ? 'scale-110 border-[var(--ink-primary)]' : 'border-transparent hover:scale-105'
                    }`}
                    style={{ backgroundColor: swatchColor }}
                  />
                );
              })}
            </div>

            {/* Width + Undo / Clear */}
            <div className="flex items-center gap-1">
              {WIDTH_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => setStrokeWidth(opt.value)}
                  aria-label={`${opt.label} stroke`}
                  aria-pressed={strokeWidth === opt.value}
                  className={`h-7 px-2 rounded text-[11px] font-bold border ${
                    strokeWidth === opt.value
                      ? 'bg-[var(--bg-surface-hover)] text-[var(--ink-primary)] border-[var(--border-ink)]'
                      : 'text-[var(--ink-muted)] border-transparent hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                aria-label="Undo last stroke"
                title="Undo last stroke"
                className="p-1.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-35"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={() => setStrokes([])}
                aria-label="Clear drawing"
                title="Clear drawing"
                className="p-1.5 rounded text-[var(--ink-secondary)] hover:text-[var(--accent-coral)] disabled:opacity-35"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Interactive Dot-Grid Sketch Canvas */}
          <div className="relative rounded-xl border-[1.5px] border-[var(--border-ink)] bg-[var(--bg-surface-soft)] overflow-hidden paper-grid-bg">
            <canvas
              ref={canvasRef}
              data-testid="draw-session-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
              className="block w-full h-[190px] touch-none cursor-crosshair"
            />
            {strokes.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="font-display text-lg text-[var(--ink-muted)] opacity-80">
                  Draw a checkmark, star, or doodle to mark this day…
                </span>
              </div>
            )}
          </div>

          {/* Resource Selector */}
          <div className="space-y-1">
            <label
              htmlFor="draw-session-resource"
              className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]"
            >
              Resource
            </label>
            <select
              id="draw-session-resource"
              data-testid="draw-session-resource"
              value={resourceId}
              onChange={(e) => setResourceId(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] text-xs font-bold text-[var(--ink-primary)]"
            >
              {resources.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>

          {/* Optional Study Duration + Note */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="draw-session-minutes"
                className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]"
              >
                Time Studied (optional)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="draw-session-minutes"
                  data-testid="draw-session-minutes"
                  type="number"
                  min={0}
                  max={600}
                  value={minutesInput}
                  onChange={(e) => setMinutesInput(e.target.value)}
                  className="w-20 h-9 px-2.5 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-xs font-mono tabular-nums font-bold text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent-blue)]"
                />
                <div className="flex items-center gap-1 flex-wrap">
                  {QUICK_MINUTES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMinutesInput(String(m))}
                      className={`h-7 px-2 rounded text-[11px] font-mono tabular-nums font-bold border transition-colors ${
                        parsedMinutes === m
                          ? 'bg-[var(--accent-blue-soft)] text-[var(--accent-blue)] border-[var(--border-ink)]'
                          : 'bg-[var(--bg-surface-soft)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-ink)]'
                      }`}
                    >
                      {m === 0 ? 'Mark' : `${m}m`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="draw-session-note"
                className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]"
              >
                Short Note (optional)
              </label>
              <input
                id="draw-session-note"
                data-testid="draw-session-note"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What did you cover?"
                className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent-blue)]"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] flex items-center justify-between gap-2">
          <span className="text-[11px] text-[var(--ink-muted)]">
            {strokes.length > 0
              ? `${strokes.length} ${strokes.length === 1 ? 'stroke' : 'strokes'} ready`
              : 'Draw a mark above or enter minutes'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3 rounded-lg text-xs font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="draw-session-save-btn"
              disabled={!canSave}
              className="ink-btn-primary h-9 px-4 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Study Mark</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
