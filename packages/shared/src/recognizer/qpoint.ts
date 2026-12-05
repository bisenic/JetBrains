import type { Point, Stroke } from '../glyph';

/**
 * $Q point-cloud matching (Vatavu, Anthony, Wobbrock, MobileHCI 2018), the "super-quick" successor of $P.
 *
 * A drawing becomes a cloud of `n` points: resampled along all strokes, scaled uniformly by its longer side
 * and moved so its centroid is at the origin. Stroke order, stroke direction, position and size stop
 * mattering. Rotation is NOT normalized on purpose: `<-` must not match `->`.
 *
 * Matching is the greedy weighted point-to-point assignment of $P, sped up with $Q's lookup-table lower
 * bound (skip start points that cannot win) and early abandoning (stop summing once a better match is known).
 * Distances are squared Euclidean, as in $Q.
 */

/** $Q's integer grid and lookup table sizes. */
const MAX_INT_COORD = 1024;
const LUT_SIZE = 64;
const LUT_SCALE = MAX_INT_COORD / LUT_SIZE;

export interface Cloud {
  readonly n: number;
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  /** LUT cell of each point (row-major `cx * LUT_SIZE + cy`). */
  readonly cells: Uint16Array;
  /** For every LUT cell, the index of this cloud's nearest point. */
  readonly lut: Uint16Array;
}

function strokeLength(stroke: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < stroke.length; i += 1) {
    const a = stroke[i - 1] as Point;
    const b = stroke[i] as Point;
    length += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return length;
}

/**
 * How many of the `n` points each stroke gets: proportional to its length, but every stroke gets at least
 * one point and a short stroke is treated as at least `minShare` of the drawing. Plain $P resampling gives a
 * dot (the `.` of `?` or `?.`) zero points, which would make `?.` identical to a `?` without its dot.
 */
function allocate(lengths: readonly number[], n: number, minShare: number): number[] {
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const floor = total * minShare;
  const weights = lengths.map((length) => Math.max(length, floor, Number.EPSILON));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const exact = weights.map((weight) => (weight / weightSum) * n);
  const counts = exact.map((value) => Math.max(1, Math.floor(value)));
  let assigned = counts.reduce((sum, count) => sum + count, 0);
  // Largest remainder first, until the counts add up to n exactly.
  const order = exact.map((value, i) => ({ i, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest);
  for (let k = 0; assigned < n; k = (k + 1) % order.length) {
    const i = (order[k] as { i: number }).i;
    counts[i] = (counts[i] as number) + 1;
    assigned += 1;
  }
  for (let k = 0; assigned > n; k = (k + 1) % counts.length) {
    // Only reachable when there are more strokes than points; take from the largest.
    let largest = 0;
    for (let i = 1; i < counts.length; i += 1) if ((counts[i] as number) > (counts[largest] as number)) largest = i;
    if ((counts[largest] as number) <= 1) break;
    counts[largest] = (counts[largest] as number) - 1;
    assigned -= 1;
  }
  return counts;
}

/** Evenly spaced points along one stroke; one point = the stroke's centre (a dot). */
function resampleInto(stroke: readonly Point[], count: number, out: Point[]): void {
  const length = strokeLength(stroke);
  if (count === 1 || length === 0) {
    let x = 0;
    let y = 0;
    for (const p of stroke) {
      x += p.x;
      y += p.y;
    }
    const centre = { x: x / stroke.length, y: y / stroke.length };
    for (let i = 0; i < count; i += 1) out.push({ ...centre });
    return;
  }
  const step = length / (count - 1);
  const first = stroke[0] as Point;
  out.push({ x: first.x, y: first.y });
  let travelled = 0;
  let segment = 1;
  for (let i = 1; i < count - 1; i += 1) {
    const target = step * i;
    let a = stroke[segment - 1] as Point;
    let b = stroke[segment] as Point;
    let d = Math.hypot(b.x - a.x, b.y - a.y);
    while (travelled + d < target && segment < stroke.length - 1) {
      travelled += d;
      segment += 1;
      a = stroke[segment - 1] as Point;
      b = stroke[segment] as Point;
      d = Math.hypot(b.x - a.x, b.y - a.y);
    }
    const ratio = d === 0 ? 0 : Math.min(1, (target - travelled) / d);
    out.push({ x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio });
  }
  const last = stroke[stroke.length - 1] as Point;
  out.push({ x: last.x, y: last.y });
}

/**
 * Strokes (any units) -> normalized $Q cloud of exactly `n` points. Null when there is nothing to match:
 * no points, or every point in the same place.
 */
export function makeCloud(strokes: readonly Stroke[], n: number, minStrokeShare: number): Cloud | null {
  const drawn = strokes.filter((stroke) => stroke.length > 0);
  if (drawn.length === 0 || n < 2) return null;

  const points: Point[] = [];
  const counts = allocate(drawn.map(strokeLength), n, minStrokeShare);
  drawn.forEach((stroke, i) => resampleInto(stroke, counts[i] as number, points));

  // Scale uniformly by the longer side, then translate the centroid to the origin.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y } of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const size = Math.max(maxX - minX, maxY - minY);
  if (!(size > 0)) return null;

  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  let cx = 0;
  let cy = 0;
  points.forEach(({ x, y }, i) => {
    xs[i] = (x - minX) / size;
    ys[i] = (y - minY) / size;
    cx += xs[i] as number;
    cy += ys[i] as number;
  });
  cx /= n;
  cy /= n;
  const cells = new Uint16Array(n);
  const gx = new Float64Array(n);
  const gy = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    xs[i] = (xs[i] as number) - cx;
    ys[i] = (ys[i] as number) - cy;
    // Coordinates are now within [-1, 1]: map them onto $Q's integer grid and its LUT.
    const ix = Math.round((((xs[i] as number) + 1) / 2) * (MAX_INT_COORD - 1));
    const iy = Math.round((((ys[i] as number) + 1) / 2) * (MAX_INT_COORD - 1));
    gx[i] = ix / LUT_SCALE;
    gy[i] = iy / LUT_SCALE;
    cells[i] = Math.floor(ix / LUT_SCALE) * LUT_SIZE + Math.floor(iy / LUT_SCALE);
  }

  const lut = new Uint16Array(LUT_SIZE * LUT_SIZE);
  for (let x = 0; x < LUT_SIZE; x += 1) {
    for (let y = 0; y < LUT_SIZE; y += 1) {
      let best = Infinity;
      let index = 0;
      for (let i = 0; i < n; i += 1) {
        const dx = x - (gx[i] as number);
        const dy = y - (gy[i] as number);
        const d = dx * dx + dy * dy;
        if (d < best) {
          best = d;
          index = i;
        }
      }
      lut[x * LUT_SIZE + y] = index;
    }
  }
  return { n, xs, ys, cells, lut };
}

/** Greedy matching from start point `start`; returns early once the sum reaches `minSoFar`. */
function cloudDistance(a: Cloud, b: Cloud, start: number, minSoFar: number, unmatched: Int32Array): number {
  const n = a.n;
  for (let j = 0; j < n; j += 1) unmatched[j] = j;
  let left = n;
  let i = start;
  let weight = n;
  let sum = 0;
  do {
    const ax = a.xs[i] as number;
    const ay = a.ys[i] as number;
    let best = Infinity;
    let slot = 0;
    for (let k = 0; k < left; k += 1) {
      const j = unmatched[k] as number;
      const dx = ax - (b.xs[j] as number);
      const dy = ay - (b.ys[j] as number);
      const d = dx * dx + dy * dy;
      if (d < best) {
        best = d;
        slot = k;
      }
    }
    left -= 1;
    unmatched[slot] = unmatched[left] as number;
    sum += weight * best;
    if (sum >= minSoFar) return sum;
    weight -= 1;
    i = (i + 1) % n;
  } while (i !== start);
  return sum;
}

/** $Q lower bounds of `cloudDistance(a, b, start)` for every start = 0, step, 2*step, ... */
function lowerBounds(a: Cloud, b: Cloud, step: number, sat: Float64Array): Float64Array {
  const n = a.n;
  const bounds = new Float64Array(Math.floor(n / step) + 1);
  let first = 0;
  for (let i = 0; i < n; i += 1) {
    const j = b.lut[a.cells[i] as number] as number;
    const dx = (a.xs[i] as number) - (b.xs[j] as number);
    const dy = (a.ys[i] as number) - (b.ys[j] as number);
    const d = dx * dx + dy * dy;
    sat[i] = i === 0 ? d : (sat[i - 1] as number) + d;
    first += (n - i) * d;
  }
  bounds[0] = first;
  const total = sat[n - 1] as number;
  for (let i = step, k = 1; i < n; i += step, k += 1) bounds[k] = first + i * total - n * (sat[i - 1] as number);
  return bounds;
}

/**
 * $Q cloud distance (both directions, several start points). Returns `minSoFar` or more when the two
 * clouds cannot beat it, so pass the best distance found so far to skip hopeless templates quickly.
 * Both clouds must have the same `n`.
 */
export function cloudMatch(candidate: Cloud, template: Cloud, minSoFar: number = Infinity): number {
  const n = candidate.n;
  const step = Math.max(1, Math.floor(Math.sqrt(n)));
  const sat = new Float64Array(n);
  const lb1 = lowerBounds(candidate, template, step, sat);
  const lb2 = lowerBounds(template, candidate, step, sat);
  const unmatched = new Int32Array(n);
  let best = minSoFar;
  for (let i = 0, k = 0; i < n; i += step, k += 1) {
    if ((lb1[k] as number) < best) best = Math.min(best, cloudDistance(candidate, template, i, best, unmatched));
    if ((lb2[k] as number) < best) best = Math.min(best, cloudDistance(template, candidate, i, best, unmatched));
  }
  return best;
}

/** Sum of the matching weights n + (n-1) + ... + 1: divides a cloud distance into a mean squared distance. */
export function weightSum(n: number): number {
  return (n * (n + 1)) / 2;
}
