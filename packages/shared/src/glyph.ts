import { GLYPH_MAX_STROKES, GLYPH_POINTS_PER_STROKE, type Glyph } from './protocol';

/**
 * Glyph helpers: raw touch strokes <-> the compact wire `Glyph`.
 * Used by the phone (encode), the server (validate, score) and the calibration tool.
 */

export interface Point {
  x: number;
  y: number;
}
export type Stroke = Point[];

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

const QUANT_MAX = 255;
/** Upper bound the server accepts per stroke: generous, but stops a hostile client sending megabytes. */
export const GLYPH_MAX_POINTS_PER_STROKE = 64;

/** Null when there are no points at all. */
export function boundingBox(strokes: readonly Stroke[]): Box | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const { x, y } of stroke) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (minX === Infinity) return null;
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

/**
 * Move and scale the strokes into the 0..1 square of their own bounding box.
 * The scale is uniform (by the longer side) and the shorter side is centred, so the drawing
 * keeps its proportions: a flat `~` stays flat on the big screen instead of being stretched.
 * A single dot ends up at the centre.
 */
export function normalizeStrokes(strokes: readonly Stroke[]): Stroke[] {
  const box = boundingBox(strokes);
  if (!box) return strokes.map(() => []);
  const size = Math.max(box.width, box.height);
  if (size === 0) return strokes.map((stroke) => stroke.map(() => ({ x: 0.5, y: 0.5 })));
  const offsetX = (1 - box.width / size) / 2;
  const offsetY = (1 - box.height / size) / 2;
  return strokes.map((stroke) =>
    stroke.map(({ x, y }) => ({ x: (x - box.minX) / size + offsetX, y: (y - box.minY) / size + offsetY })),
  );
}

export function pathLength(stroke: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < stroke.length; i += 1) {
    const a = stroke[i - 1] as Point;
    const b = stroke[i] as Point;
    length += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return length;
}

/**
 * Resample to exactly `count` points spaced evenly along the stroke (first and last kept).
 * An empty stroke stays empty; a dot becomes `count` copies of itself.
 */
export function resampleStroke(stroke: readonly Point[], count: number = GLYPH_POINTS_PER_STROKE): Stroke {
  const first = stroke[0];
  if (!first || count < 1) return [];
  const total = pathLength(stroke);
  if (count === 1 || total === 0) return Array.from({ length: count }, () => ({ x: first.x, y: first.y }));

  const step = total / (count - 1);
  const out: Stroke = [{ x: first.x, y: first.y }];
  let travelled = 0; // path length at the start of the current segment
  let segment = 1;
  for (let i = 1; i < count - 1; i += 1) {
    const target = step * i;
    let a = stroke[segment - 1] as Point;
    let b = stroke[segment] as Point;
    let length = Math.hypot(b.x - a.x, b.y - a.y);
    while (travelled + length < target && segment < stroke.length - 1) {
      travelled += length;
      segment += 1;
      a = stroke[segment - 1] as Point;
      b = stroke[segment] as Point;
      length = Math.hypot(b.x - a.x, b.y - a.y);
    }
    const ratio = length === 0 ? 0 : Math.min(1, (target - travelled) / length);
    out.push({ x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio });
  }
  const last = stroke[stroke.length - 1] as Point;
  out.push({ x: last.x, y: last.y });
  return out;
}

/** 0..1 -> 0..255 (clamped, rounded). */
export function quantize(value: number): number {
  if (!(value > 0)) return 0; // also catches NaN
  return value >= 1 ? QUANT_MAX : Math.round(value * QUANT_MAX);
}

/** 0..255 -> 0..1. */
export function dequantize(value: number): number {
  return value / QUANT_MAX;
}

/** Points in 0..1 -> [x0, y0, x1, y1, ...] uint8 values. */
export function quantizeStroke(stroke: readonly Point[]): number[] {
  const out: number[] = [];
  for (const { x, y } of stroke) out.push(quantize(x), quantize(y));
  return out;
}

export function dequantizeStroke(values: readonly number[]): Stroke {
  const out: Stroke = [];
  for (let i = 0; i + 1 < values.length; i += 2) {
    out.push({ x: dequantize(values[i] as number), y: dequantize(values[i + 1] as number) });
  }
  return out;
}

/**
 * Raw strokes (any units, e.g. canvas pixels) -> wire glyph: normalize to the bounding box,
 * resample each stroke, quantize. Empty strokes are dropped. Does not enforce the stroke limit:
 * the recognizer rejects drawings with too many strokes.
 */
export function encodeGlyph(strokes: readonly Stroke[], pointsPerStroke: number = GLYPH_POINTS_PER_STROKE): Glyph {
  const drawn = strokes.filter((stroke) => stroke.length > 0);
  return {
    strokes: normalizeStrokes(drawn).map((stroke) => quantizeStroke(resampleStroke(stroke, pointsPerStroke))),
  };
}

/** Wire glyph -> strokes with coordinates in 0..1 (y down, like the phone canvas). */
export function decodeGlyph(glyph: Glyph): Stroke[] {
  return glyph.strokes.map(dequantizeStroke);
}

/** Structural check for a glyph that arrived over the network. */
export function isValidGlyph(value: unknown, maxStrokes: number = GLYPH_MAX_STROKES): value is Glyph {
  if (typeof value !== 'object' || value === null) return false;
  const { strokes } = value as { strokes?: unknown };
  if (!Array.isArray(strokes) || strokes.length === 0 || strokes.length > maxStrokes) return false;
  for (const stroke of strokes as unknown[]) {
    if (!Array.isArray(stroke)) return false;
    if (stroke.length < 2 || stroke.length % 2 !== 0 || stroke.length > GLYPH_MAX_POINTS_PER_STROKE * 2) return false;
    for (const n of stroke as unknown[]) {
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > QUANT_MAX) return false;
    }
  }
  return true;
}
