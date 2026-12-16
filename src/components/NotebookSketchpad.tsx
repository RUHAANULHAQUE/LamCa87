import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Highlighter, PenTool, Trash2, Undo2 } from 'lucide-react';
import type { SketchPoint, SketchStroke, SketchTool } from '../types/lamca';

const MAX_STROKES = 350;

interface NotebookSketchpadProps {
  strokes: SketchStroke[];
  onChange?: (nextStrokes: SketchStroke[]) => void;
  defaultExpanded?: boolean;
  heightPx?: number;
  label?: string;
  readOnly?: boolean;
}

const INK_SWATCHES: Array<{ key: string; label: string; light: string; dark: string }> = [
  { key: 'ink', label: 'Ink', light: '#232730', dark: '#F5F0E6' },
  { key: 'blue', label: 'Blue', light: '#1D4ED8', dark: '#7DD3FC' },
  { key: 'amber', label: 'Amber', light: '#D97706', dark: '#FCD34D' },
  { key: 'sage', label: 'Green', light: '#15803D', dark: '#6EE7B7' },
  { key: 'coral', label: 'Coral', light: '#C2410C', dark: '#FDA4AF' },
];

const WIDTH_OPTIONS = [
  { label: 'Fine', value: 2 },
  { label: 'Medium', value: 4 },
  { label: 'Bold', value: 7 },
];

function resolveStrokeColor(colorKey: string, isDark: boolean): string {
  const match = INK_SWATCHES.find((s) => s.key === colorKey);
  if (match) return isDark ? match.dark : match.light;
  return colorKey || (isDark ? '#F5F0E6' : '#232730');
}

function drawStrokesOnCanvas(
  canvas: HTMLCanvasElement,
  strokes: SketchStroke[],
  draftStroke: SketchStroke | null
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(rect.width * dpr);
  const targetH = Math.round(rect.height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);

  const isDark = document.documentElement.classList.contains('dark');
  const scaleFactor = Math.max(0.65, rect.width / 420);
  const all = draftStroke ? [...strokes, draftStroke] : strokes;

  for (const stroke of all) {
    if (stroke.points.length === 0) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = resolveStrokeColor(stroke.color, isDark);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.globalAlpha = stroke.tool === 'highlighter' ? 0.34 : 0.96;
    const width =
      stroke.tool === 'highlighter'
        ? Math.max(10, stroke.width * 3.2 * scaleFactor)
        : Math.max(1.2, stroke.width * scaleFactor);
    ctx.lineWidth = width;

    const pts = stroke.points.map((p) => ({ x: p.x * rect.width, y: p.y * rect.height }));
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i += 1) {
        const midX = (pts[i].x + pts[i + 1].x) / 2;
        const midY = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export const NotebookSketchpad: React.FC<NotebookSketchpadProps> = ({
  strokes,
  onChange,
  defaultExpanded = false,
  heightPx = 200,
  label = 'Sketchpad',
  readOnly = false,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [tool, setTool] = useState<SketchTool>('pen');
  const [color, setColor] = useState<string>('ink');
  const [strokeWidth, setStrokeWidth] = useState<number>(4);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const draftStrokeRef = useRef<SketchStroke | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  const atStrokeLimit = strokes.length >= MAX_STROKES;

  const redraw = useCallback(() => {
    if (!canvasRef.current) return;
    drawStrokesOnCanvas(canvasRef.current, strokesRef.current, draftStrokeRef.current);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const frame = window.requestAnimationFrame(redraw);
    const observer = new MutationObserver(redraw);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && canvasRef.current
        ? new ResizeObserver(redraw)
        : null;
    if (resizeObserver && canvasRef.current) resizeObserver.observe(canvasRef.current);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      resizeObserver?.disconnect();
    };
  }, [expanded, strokes, redraw]);

  const toNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): SketchPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, Number(((e.clientX - rect.left) / rect.width).toFixed(4)))),
      y: Math.max(0, Math.min(1, Number(((e.clientY - rect.top) / rect.height).toFixed(4)))),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly) return;
    if (activePointerIdRef.current !== null) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (strokesRef.current.length >= MAX_STROKES) return;
    const pt = toNormalizedPoint(e);
    if (!pt) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events without pointer capture support
    }
    activePointerIdRef.current = e.pointerId;
    drawingRef.current = true;
    draftStrokeRef.current = {
      id: `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      tool,
      color,
      width: strokeWidth,
      points: [pt],
    };
    redraw();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || !drawingRef.current || !draftStrokeRef.current) return;
    if (activePointerIdRef.current !== e.pointerId) return;
    const pt = toNormalizedPoint(e);
    if (!pt) return;
    const pts = draftStrokeRef.current.points;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.004) return;
    if (pts.length < 1800) {
      pts.push(pt);
      redraw();
    }
  };

  const finishStroke = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    if (e && activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
      return;
    }
    activePointerIdRef.current = null;
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const finished = draftStrokeRef.current;
    draftStrokeRef.current = null;
    if (finished && finished.points.length > 0 && strokesRef.current.length < MAX_STROKES) {
      const next = [...strokesRef.current, finished];
      onChange?.(next);
    }
  };

  const handleUndoStroke = () => {
    if (readOnly || strokes.length === 0) return;
    onChange?.(strokes.slice(0, -1));
  };

  const handleClear = () => {
    if (readOnly || strokes.length === 0) return;
    onChange?.([]);
  };

  return (
    <div
      data-testid="notebook-sketchpad"
      className="rounded-lg border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/70 overflow-hidden"
    >
      <button
        type="button"
        data-testid="sketchpad-toggle-btn"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--bg-surface-hover)] transition-colors"
      >
        <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--ink-primary)]">
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />
          )}
          <PenTool className="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
          <span>{label}</span>
        </span>
        <span className="text-xs font-semibold text-[var(--ink-secondary)]">
          {strokes.length > 0
            ? `${strokes.length} ${strokes.length === 1 ? 'stroke' : 'strokes'}`
            : readOnly
              ? 'No sketch'
              : expanded
                ? 'Draw diagrams below'
                : 'Draw a sketch'}
        </span>
      </button>

      {expanded && (
        <div className="px-2.5 pb-2.5 space-y-2 border-t border-[var(--border-subtle)] pt-2">
          {/* Drawing Controls */}
          {!readOnly && (
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  data-testid="sketch-tool-pen"
                  aria-pressed={tool === 'pen'}
                  onClick={() => setTool('pen')}
                  title="Pen"
                  className={`inline-flex items-center gap-1 h-7 px-2 text-xs font-bold rounded border ${
                    tool === 'pen'
                      ? 'bg-[var(--accent-blue-soft)] text-[var(--accent-blue)] border-[var(--border-ink)]'
                      : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-subtle)]'
                  }`}
                >
                  <PenTool className="w-3 h-3" aria-hidden="true" />
                  <span>Pen</span>
                </button>
                <button
                  type="button"
                  data-testid="sketch-tool-highlighter"
                  aria-pressed={tool === 'highlighter'}
                  onClick={() => setTool('highlighter')}
                  title="Highlighter"
                  className={`inline-flex items-center gap-1 h-7 px-2 text-xs font-bold rounded border ${
                    tool === 'highlighter'
                      ? 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber)] border-[var(--border-ink)]'
                      : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-subtle)]'
                  }`}
                >
                  <Highlighter className="w-3 h-3" aria-hidden="true" />
                  <span>Highlight</span>
                </button>

                <div className="inline-flex items-center gap-1 ml-1" role="group" aria-label="Ink color">
                  {INK_SWATCHES.map((swatch) => {
                    const active = color === swatch.key;
                    return (
                      <button
                        key={swatch.key}
                        type="button"
                        onClick={() => setColor(swatch.key)}
                        aria-label={`${swatch.label} ink`}
                        aria-pressed={active}
                        title={swatch.label}
                        style={{
                          backgroundColor:
                            swatch.key === 'ink' ? 'var(--ink-primary)' : swatch.light,
                        }}
                        className={`w-5 h-5 rounded-full border-2 transition-transform ${
                          active
                            ? 'border-[var(--accent-blue)] scale-115 ring-2 ring-[var(--accent-blue-soft)]'
                            : 'border-[var(--border-ink)]/60 hover:scale-105'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-1">
                {WIDTH_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setStrokeWidth(opt.value)}
                    aria-label={`${opt.label} stroke`}
                    aria-pressed={strokeWidth === opt.value}
                    title={opt.label}
                    className={`h-7 px-1.5 text-xs font-bold rounded border ${
                      strokeWidth === opt.value
                        ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-ink)]'
                        : 'bg-transparent text-[var(--ink-muted)] border-transparent hover:border-[var(--border-subtle)]'
                    }`}
                  >
                    {opt.label[0]}
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="sketch-undo-btn"
                  onClick={handleUndoStroke}
                  disabled={strokes.length === 0}
                  aria-label="Undo last stroke"
                  title="Undo last stroke"
                  className="p-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-ink)] text-[var(--ink-primary)] disabled:opacity-35"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="sketch-clear-btn"
                  onClick={handleClear}
                  disabled={strokes.length === 0}
                  aria-label="Clear sketch"
                  title="Clear sketch"
                  className="p-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-ink)] text-[var(--accent-coral)] disabled:opacity-35"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {!readOnly && atStrokeLimit && (
            <div
              role="status"
              className="px-2.5 py-1.5 rounded-md bg-[var(--accent-amber-soft)] border border-[var(--border-ink)] text-xs font-semibold text-[var(--ink-primary)]"
            >
              Sketch limit reached ({MAX_STROKES} strokes) — undo or clear to draw more.
            </div>
          )}

          {/* Drawing Canvas */}
          <div className="relative rounded-lg border-[1.5px] border-[var(--border-ink)] notebook-paper overflow-hidden">
            <canvas
              ref={canvasRef}
              data-testid="notebook-sketch-canvas"
              style={{ height: `${heightPx}px` }}
              className={`block w-full touch-none ${
                readOnly
                  ? 'cursor-default pointer-events-none'
                  : atStrokeLimit
                    ? 'cursor-not-allowed'
                    : 'cursor-crosshair'
              }`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
              onLostPointerCapture={finishStroke}
            />
            {strokes.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[var(--ink-muted)] select-none">
                {readOnly
                  ? 'No sketch saved for this topic.'
                  : 'Sketch formulas, mind-maps, or diagrams here…'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
