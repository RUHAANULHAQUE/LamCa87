import type { SketchStroke, ThemeMode } from '../types/lamca';

export interface InkSwatch {
  key: string;
  label: string;
  paperColor: string;
  sketchColor: string;
}

export const INK_SWATCHES: InkSwatch[] = [
  { key: 'ink', label: 'Ink', paperColor: '#1E1B18', sketchColor: '#F3EEE5' },
  { key: 'blue', label: 'Cobalt', paperColor: '#1D4ED8', sketchColor: '#60A5FA' },
  { key: 'coral', label: 'Crimson', paperColor: '#DC2626', sketchColor: '#F87171' },
  { key: 'sage', label: 'Forest', paperColor: '#15803D', sketchColor: '#4ADE80' },
  { key: 'amber', label: 'Highlight', paperColor: '#D97706', sketchColor: '#FBBF24' },
];

export function resolveStrokeColor(colorKey: string, theme: ThemeMode): string {
  const swatch = INK_SWATCHES.find((s) => s.key === colorKey);
  if (swatch) return theme === 'sketchbook' ? swatch.sketchColor : swatch.paperColor;
  return colorKey;
}

export function drawStrokesOnCanvas(
  ctx: CanvasRenderingContext2D,
  strokes: SketchStroke[],
  width: number,
  height: number,
  theme: ThemeMode,
  referenceWidth: number = 520
) {
  ctx.clearRect(0, 0, width, height);
  const scaleFactor = Math.max(0.45, width / referenceWidth);

  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = resolveStrokeColor(stroke.color, theme);
    ctx.globalAlpha = stroke.tool === 'highlighter' ? 0.34 : 0.96;
    ctx.lineWidth = (stroke.tool === 'highlighter' ? stroke.width * 3.4 : stroke.width) * scaleFactor;

    ctx.beginPath();
    const first = stroke.points[0];
    ctx.moveTo(first.x * width, first.y * height);

    if (stroke.points.length === 1) {
      ctx.lineTo(first.x * width + 0.5, first.y * height + 0.5);
    } else {
      for (let i = 1; i < stroke.points.length; i += 1) {
        const prev = stroke.points[i - 1];
        const curr = stroke.points[i];
        const midX = ((prev.x + curr.x) / 2) * width;
        const midY = ((prev.y + curr.y) / 2) * height;
        ctx.quadraticCurveTo(prev.x * width, prev.y * height, midX, midY);
      }
      const last = stroke.points[stroke.points.length - 1];
      ctx.lineTo(last.x * width, last.y * height);
    }
    ctx.stroke();
    ctx.restore();
  }
}

/** Builds a smooth SVG path `d` attribute for normalized (0..1) stroke points inside a viewBox. */
export function buildStrokeSvgPath(
  stroke: SketchStroke,
  vbWidth: number = 100,
  vbHeight: number = 68
): string {
  const pts = stroke.points;
  if (pts.length === 0) return '';
  const x0 = pts[0].x * vbWidth;
  const y0 = pts[0].y * vbHeight;
  if (pts.length === 1) {
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} L ${(x0 + 0.6).toFixed(2)} ${(y0 + 0.6).toFixed(2)}`;
  }
  const cmds: string[] = [`M ${x0.toFixed(2)} ${y0.toFixed(2)}`];
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const midX = ((prev.x + curr.x) / 2) * vbWidth;
    const midY = ((prev.y + curr.y) / 2) * vbHeight;
    cmds.push(
      `Q ${(prev.x * vbWidth).toFixed(2)} ${(prev.y * vbHeight).toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`
    );
  }
  const last = pts[pts.length - 1];
  cmds.push(`L ${(last.x * vbWidth).toFixed(2)} ${(last.y * vbHeight).toFixed(2)}`);
  return cmds.join(' ');
}
