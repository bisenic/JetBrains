import { boundingBox, type Stroke } from '../glyph';
import type { EventConfig } from '../data/schema';

/**
 * Checks on the RAW strokes, before `encodeGlyph` normalizes them away (the wire glyph always fills its
 * own box, so the server cannot tell a tiny scribble from a big drawing). The phone calls this first and
 * does not send a rejected drawing. Numbers come from `event.drawing`.
 */

export type DrawingRules = Pick<EventConfig['drawing'], 'minBoxPct' | 'maxStrokes'>;

export interface CanvasSize {
  width: number;
  height: number;
}

export type DrawingRejection = 'empty' | 'too_many_strokes' | 'too_few_points' | 'too_small';

/** A drawing needs at least this many raw points in total: fewer is a tap, not a shape. */
const MIN_RAW_POINTS = 2;

/**
 * True when the drawing's bounding box is smaller than `minBoxPct` of the canvas: its longer side is
 * shorter than that share of the canvas's shorter side. An empty drawing is too small.
 */
export function isTooSmall(strokes: readonly Stroke[], canvas: CanvasSize, minBoxPct: number): boolean {
  const box = boundingBox(strokes);
  if (!box) return true;
  return Math.max(box.width, box.height) < minBoxPct * Math.min(canvas.width, canvas.height);
}

/** Why the phone should not submit this drawing, or null when it is fine to score. */
export function checkDrawing(strokes: readonly Stroke[], canvas: CanvasSize, rules: DrawingRules): DrawingRejection | null {
  const drawn = strokes.filter((stroke) => stroke.length > 0);
  if (drawn.length === 0) return 'empty';
  if (drawn.length > rules.maxStrokes) return 'too_many_strokes';
  if (drawn.reduce((sum, stroke) => sum + stroke.length, 0) < MIN_RAW_POINTS) return 'too_few_points';
  if (isTooSmall(drawn, canvas, rules.minBoxPct)) return 'too_small';
  return null;
}
