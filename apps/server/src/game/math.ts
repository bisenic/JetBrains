export const clamp = (value: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, value));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const round2 = (value: number): number => Math.round(value * 100) / 100;
export const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Wrap to (-PI, PI]. */
export function wrapAngle(angle: number): number {
  const wrapped = angle % (Math.PI * 2);
  if (wrapped > Math.PI) return wrapped - Math.PI * 2;
  if (wrapped <= -Math.PI) return wrapped + Math.PI * 2;
  return wrapped;
}

/** Arena plane angle from a to b: 0 = +x, PI/2 = +z. */
export function angleTo(ax: number, az: number, bx: number, bz: number): number {
  return Math.atan2(bz - az, bx - ax);
}

/** Rotate `current` toward `target` by at most `maxStep` radians. */
export function turnToward(current: number, target: number, maxStep: number): number {
  const diff = wrapAngle(target - current);
  return Math.abs(diff) <= maxStep ? target : wrapAngle(current + Math.sign(diff) * maxStep);
}

/** Shortest distance from point p to the segment a-b. */
export function segmentPointDistance(ax: number, az: number, bx: number, bz: number, px: number, pz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq === 0 ? 0 : clamp(((px - ax) * dx + (pz - az) * dz) / lengthSq, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** The point of segment a-b closest to p. */
/** A round blob, or a rounded bar when `toX`/`toZ` are set (see `arenaShape` in the data schema). */
export interface Shape {
  x: number;
  z: number;
  radiusM: number;
  toX?: number | undefined;
  toZ?: number | undefined;
}

/** The point of the shape's centre line nearest to (px, pz). */
export function closestOnShape(shape: Shape, px: number, pz: number): { x: number; z: number } {
  return closestOnSegment(shape.x, shape.z, shape.toX ?? shape.x, shape.toZ ?? shape.z, px, pz);
}

/** True when a circle of `radius` at (px, pz) overlaps the shape. */
export function touchesShape(shape: Shape, px: number, pz: number, radius: number): boolean {
  const near = closestOnShape(shape, px, pz);
  return Math.hypot(px - near.x, pz - near.z) < shape.radiusM + radius;
}

export function closestOnSegment(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  px: number,
  pz: number,
): { x: number; z: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq === 0 ? 0 : clamp(((px - ax) * dx + (pz - az) * dz) / lengthSq, 0, 1);
  return { x: ax + dx * t, z: az + dz * t };
}

/** Shortest distance between segments p1-p2 and q1-q2 (0 when they cross). */
export function segmentSegmentDistance(
  p1x: number,
  p1z: number,
  p2x: number,
  p2z: number,
  q1x: number,
  q1z: number,
  q2x: number,
  q2z: number,
): number {
  const side = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number =>
    (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d1 = side(q1x, q1z, q2x, q2z, p1x, p1z);
  const d2 = side(q1x, q1z, q2x, q2z, p2x, p2z);
  const d3 = side(p1x, p1z, p2x, p2z, q1x, q1z);
  const d4 = side(p1x, p1z, p2x, p2z, q2x, q2z);
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0;
  return Math.min(
    segmentPointDistance(q1x, q1z, q2x, q2z, p1x, p1z),
    segmentPointDistance(q1x, q1z, q2x, q2z, p2x, p2z),
    segmentPointDistance(p1x, p1z, p2x, p2z, q1x, q1z),
    segmentPointDistance(p1x, p1z, p2x, p2z, q2x, q2z),
  );
}

/** Small seeded PRNG so simulations and tests are repeatable. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(items: readonly T[], rng: () => number): T | undefined {
  return items[Math.floor(rng() * items.length)];
}

/** Fisher-Yates, returns a new array. */
export function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}
