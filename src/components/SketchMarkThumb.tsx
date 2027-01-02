import React from 'react';
import type { SketchStroke, ThemeMode } from '../types/lamca';
import { buildStrokeSvgPath, resolveStrokeColor } from '../lib/sketchRender';

interface SketchMarkThumbProps {
  strokes: SketchStroke[];
  theme: ThemeMode;
  className?: string;
  label?: string;
}

const VB_W = 100;
const VB_H = 68;

/**
 * Crisp inline vector preview of a student's hand-drawn study session mark.
 * Automatically adapts ink pigments between Warm Paper and Dark Sketchbook themes.
 */
export const SketchMarkThumb: React.FC<SketchMarkThumbProps> = ({
  strokes,
  theme,
  className = 'w-14 h-9',
  label = 'Hand-drawn study session mark',
}) => {
  if (!strokes || strokes.length === 0) return null;

  return (
    <svg
      data-testid="sketch-mark-thumb"
      viewBox={`0 0 ${VB_W} ${VB_H}`}
      className={className}
      role="img"
      aria-label={label}
      preserveAspectRatio="xMidYMid meet"
    >
      {strokes.map((stroke) => {
        const d = buildStrokeSvgPath(stroke, VB_W, VB_H);
        if (!d) return null;
        const baseWidth = Math.max(1.4, Math.min(7, stroke.width * 0.95));
        const strokeWidth = stroke.tool === 'highlighter' ? baseWidth * 2.6 : baseWidth;
        return (
          <path
            key={stroke.id}
            d={d}
            fill="none"
            stroke={resolveStrokeColor(stroke.color, theme)}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={stroke.tool === 'highlighter' ? 0.36 : 0.95}
          />
        );
      })}
    </svg>
  );
};
