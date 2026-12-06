import { encodeGlyph, type Point, type Stroke } from '../glyph';
import { SHAPE_IDS, type Glyph, type ShapeId } from '../protocol';
import type { TemplateSet } from './index';

/**
 * Synthetic drawings of every shape, for the tests and for the starter templates in `data/templates/`
 * (`scripts/make-starter-templates.ts`). Real templates recorded with /calibrate replace them.
 * Not exported from `@sb/shared`: nothing at runtime needs it.
 *
 * Coordinates are in a unit box with y pointing DOWN, like the phone canvas.
 */

const p = (x: number, y: number): Point => ({ x, y });

/** Straight polyline through the given corners, with points every ~0.03 so it looks hand drawn. */
function line(...corners: [number, number][]): Stroke {
  const out: Stroke = [];
  corners.forEach(([x, y], i) => {
    if (i === 0) {
      out.push(p(x, y));
      return;
    }
    const [px, py] = corners[i - 1] as [number, number];
    const steps = Math.max(2, Math.ceil(Math.hypot(x - px, y - py) / 0.03));
    for (let s = 1; s <= steps; s += 1) out.push(p(px + ((x - px) * s) / steps, py + ((y - py) * s) / steps));
  });
  return out;
}

/** Ellipse arc from `from` to `to` degrees (0 = right, 90 = DOWN because y points down). */
function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number): Stroke {
  const steps = Math.max(4, Math.ceil(Math.abs(to - from) / 8));
  const out: Stroke = [];
  for (let s = 0; s <= steps; s += 1) {
    const a = ((from + ((to - from) * s) / steps) * Math.PI) / 180;
    out.push(p(cx + rx * Math.cos(a), cy + ry * Math.sin(a)));
  }
  return out;
}

/** A finger dot: a tiny circle. */
const dot = (x: number, y: number): Stroke => arc(x, y, 0.025, 0.025, 0, 360);

const join = (...parts: Stroke[]): Stroke => parts.flat();

const questionHook = (): Stroke => join(arc(0.35, 0.25, 0.2, 0.2, 180, 450), line([0.35, 0.45], [0.35, 0.72]));
const chevron = (x: number, width: number, height: number): Stroke =>
  line([x, 0], [x + width, height / 2], [x, height]);

/**
 * A rounded `{` (or `}` when `tip` > `back`): hook at the top, straight down, a point at `tip` in the middle,
 * straight down again, hook at the bottom. `bulge` pushes the middle point further out.
 */
function curlyBrace(tip: number, back: number, bulge: number): Stroke {
  const dir = Math.sign(back - tip);
  const spine = tip + (back - tip) * 0.55;
  const t = tip - dir * bulge;
  return line(
    [back, 0.02],
    [spine + dir * 0.04, 0.03],
    [spine, 0.1],
    [spine, 0.38],
    [spine - dir * 0.04, 0.46],
    [t, 0.5],
    [spine - dir * 0.04, 0.54],
    [spine, 0.62],
    [spine, 0.9],
    [spine + dir * 0.04, 0.97],
    [back, 0.98],
  );
}

/** A coiled `@`: small inner ring, a tail, then the big outer loop. */
const atSign = (): Stroke =>
  join(arc(0.5, 0.5, 0.15, 0.15, 0, -360), line([0.65, 0.5], [0.66, 0.66], [0.8, 0.66]), arc(0.5, 0.5, 0.38, 0.38, 25, -290));

/** `∞` in one stroke: a lemniscate, `width` wide and `height` tall, centred in the unit box. */
function infinity(width: number, height: number): Stroke {
  const out: Stroke = [];
  for (let i = 0; i <= 48; i += 1) {
    const t = (i / 48) * Math.PI * 2;
    const d = 1 + Math.sin(t) ** 2;
    out.push(p(0.5 + ((width / 2) * Math.cos(t)) / d, 0.5 + (height * 1.4 * Math.sin(t) * Math.cos(t)) / d));
  }
  return out;
}

export const SYNTHETIC_SHAPES: Readonly<Record<ShapeId, Stroke[]>> = {
  lambda: [line([0.2, 0], [0.8, 1]), line([0.5, 0.5], [0.2, 1])],
  safe_call: [questionHook(), dot(0.75, 0.92)],
  chan: [line([0.35, 0.2], [0, 0.5], [0.35, 0.8]), line([0.05, 0.5], [1, 0.5])],
  go: [
    join(arc(0.22, 0.4, 0.2, 0.2, 0, -360), line([0.42, 0.4], [0.42, 0.8]), arc(0.24, 0.8, 0.18, 0.15, 0, 160)),
    arc(0.75, 0.4, 0.2, 0.2, 180, -180),
  ],
  amp: [
    line(
      [0.9, 1],
      [0.5, 0.55],
      [0.3, 0.35],
      [0.25, 0.15],
      [0.4, 0.02],
      [0.55, 0.12],
      [0.5, 0.3],
      [0.15, 0.6],
      [0.12, 0.85],
      [0.35, 1],
      [0.6, 0.9],
      [0.85, 0.6],
    ),
  ],
  try: [questionHook(), dot(0.35, 0.92)],
  shr: [chevron(0, 0.4, 1), chevron(0.5, 0.4, 1)],
  ushr: [chevron(0, 0.28, 0.6), chevron(0.36, 0.28, 0.6), chevron(0.72, 0.28, 0.6)],
  tilde: [Array.from({ length: 33 }, (_, i) => p(i / 32, 0.5 - 0.12 * Math.sin((2 * Math.PI * i) / 32)))],
  at: [atSign()],
  braces: [
    line([0.3, 0], [0.2, 0.05], [0.18, 0.4], [0.05, 0.5], [0.18, 0.6], [0.2, 0.95], [0.3, 1]),
    line([0.7, 0], [0.8, 0.05], [0.82, 0.4], [0.95, 0.5], [0.82, 0.6], [0.8, 0.95], [0.7, 1]),
  ],
  dollar: [join(arc(0.5, 0.3, 0.2, 0.2, 330, 90), arc(0.5, 0.7, 0.2, 0.2, 270, 510)), line([0.5, 0], [0.5, 1])],
  sigma: [line([0.8, 0], [0.1, 0], [0.5, 0.5], [0.1, 1], [0.85, 1])],
  empty_set: [arc(0.5, 0.5, 0.35, 0.35, 0, 360), line([0.1, 0.95], [0.9, 0.05])],
  // Idea's laser is drawn as `||` (logical OR): two bars, like its two eye lasers. The id stays `bang`.
  bang: [line([0.38, 0], [0.38, 1]), line([0.62, 0], [0.62, 1])],
  check: [line([0, 0.55], [0.35, 1], [1, 0])],
  // Air's tornado is drawn as an `@` too (another character, so it never competes with Py's `@`).
  whirl: [atSign()],
  loop: [infinity(1, 0.5)],
};

/**
 * Other ways people really draw the same shape (proportions, how the strokes meet, one stroke instead of two).
 * The recognizer only knows what its templates show, so each of these becomes templates as well.
 */
export const SYNTHETIC_VARIANTS: Readonly<Partial<Record<ShapeId, Stroke[][]>>> = {
  lambda: [
    [line([0.15, 0.05], [0.3, 0], [0.85, 1]), line([0.52, 0.45], [0.15, 1])], // hooked top
    [line([0.25, 0], [0.75, 1]), line([0.45, 0.38], [0.25, 1])], // short leg joins high
  ],
  chan: [
    [line([0.45, 0.15], [0, 0.5], [0.45, 0.85]), line([0.45, 0.5], [1, 0.5])], // typed like code: `<` then `-`
    [line([0.2, 0.33], [0, 0.5], [0.2, 0.67]), line([0.02, 0.5], [1, 0.5])], // small head, long shaft
    [line([0.5, 0.05], [0, 0.5], [0.5, 0.95]), line([0.05, 0.5], [0.9, 0.5])], // big head
    [line([1, 0.5], [0, 0.5], [0.32, 0.22], [0, 0.5], [0.32, 0.78])], // one stroke: shaft, then both barbs
    [line([0, 0.5], [0.35, 0.2]), line([0, 0.5], [0.35, 0.8]), line([0.02, 0.5], [1, 0.5])], // each barb on its own
    [line([1, 0.5], [0, 0.5], [0.35, 0.2]), line([0, 0.5], [0.35, 0.8])], // shaft into one barb, then the other
    [line([0.4, 0.35], [0, 0.5], [0.4, 0.65]), line([0.02, 0.5], [1, 0.5])], // narrow head
    [line([0.3, 0.05], [0, 0.5], [0.3, 0.95]), line([0.02, 0.5], [1, 0.5])], // wide, flat head
  ],
  shr: [
    [chevron(0, 0.45, 0.6), chevron(0.55, 0.45, 0.6)], // flat chevrons
    [chevron(0, 0.4, 1), chevron(0.3, 0.4, 1)], // drawn close together
    [chevron(0, 0.3, 1), chevron(0.6, 0.3, 1)], // narrow and apart
  ],
  tilde: [
    [Array.from({ length: 33 }, (_, i) => p(i / 32, 0.5 - 0.22 * Math.sin((2 * Math.PI * i) / 32)))], // big waves
    [Array.from({ length: 33 }, (_, i) => p(i / 32, 0.5 - 0.075 * Math.sin((2 * Math.PI * i) / 32)))], // gentle waves
  ],
  bang: [
    [line([0.44, 0], [0.44, 1]), line([0.56, 0], [0.56, 1])], // bars close together
    // Shorter bars with the same gap look WIDER once the drawing is scaled to its longer side, so the gap
    // must come in every proportion people draw, or short straight bars score 0.
    [line([0.3, 0], [0.3, 1]), line([0.7, 0], [0.7, 1])],
    [line([0.2, 0], [0.2, 1]), line([0.8, 0], [0.8, 1])],
    [line([0.1, 0], [0.1, 1]), line([0.9, 0], [0.9, 1])], // almost as far apart as they are tall
  ],
  // Always with the pointy middle and the hooked ends: plain `( )` must NOT be a brace (see decoys.ts).
  braces: [
    [curlyBrace(0.06, 0.32, 0), curlyBrace(0.94, 0.68, 0)], // rounded hooks
    [curlyBrace(0.2, 0.4, 0), curlyBrace(0.8, 0.6, 0)], // narrow, close together
    [curlyBrace(0.02, 0.35, 0.08), curlyBrace(0.98, 0.65, 0.08)], // big middle point
  ],
  sigma: [
    [line([0.85, 0.08], [0.1, 0], [0.55, 0.5], [0.1, 1], [0.9, 0.92])], // slanted bars
  ],
  whirl: [
    [join(arc(0.5, 0.5, 0.2, 0.2, 0, -360), arc(0.5, 0.5, 0.42, 0.42, 0, -300))], // a plain spiral, no tail
  ],
  loop: [[infinity(1, 0.75)]], // rounder loops
};

/** The base drawing first, then every variant. */
export function synthetics(shape: ShapeId): Stroke[][] {
  return [SYNTHETIC_SHAPES[shape], ...(SYNTHETIC_VARIANTS[shape] ?? [])];
}

/** Small seeded PRNG (mulberry32): deterministic templates and tests. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Variation {
  /** Max stretch per axis, 0.1 = +-10%. */
  stretch: number;
  /** Max shear. */
  shear: number;
  /** Max rotation in degrees. */
  rotateDeg: number;
  /** Max shift of a whole stroke against the others, in drawing sizes. */
  strokeShift: number;
  /** Amplitude of a slow hand wobble along each stroke, in drawing sizes. */
  wobble: number;
}

export const HAND_DRAWN: Variation = { stretch: 0.1, shear: 0.08, rotateDeg: 5, strokeShift: 0.03, wobble: 0.015 };

/**
 * A "hand drawn" copy: slightly stretched, sheared, rotated and wobbly, strokes nudged, and stroke order
 * and direction shuffled ($Q must not care about either).
 */
export function vary(strokes: readonly Stroke[], random: () => number, v: Variation = HAND_DRAWN): Stroke[] {
  const u = (max: number): number => (random() * 2 - 1) * max;
  const sx = 1 + u(v.stretch);
  const sy = 1 + u(v.stretch);
  const shear = u(v.shear);
  const angle = (u(v.rotateDeg) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const out = strokes.map((stroke) => {
    const dx = u(v.strokeShift);
    const dy = u(v.strokeShift);
    const freq = 1 + random() * 2;
    const phase = random() * Math.PI * 2;
    const moved = stroke.map(({ x, y }, i) => {
      const t = stroke.length > 1 ? i / (stroke.length - 1) : 0;
      const w = v.wobble * Math.sin(2 * Math.PI * freq * t + phase);
      const x1 = (x - 0.5 + dx + w) * sx + shear * (y - 0.5);
      const y1 = (y - 0.5 + dy - w) * sy;
      return p(x1 * cos - y1 * sin + 0.5, x1 * sin + y1 * cos + 0.5);
    });
    return random() < 0.5 ? moved.reverse() : moved;
  });
  // Fisher-Yates: stroke order must not matter either.
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as Stroke, out[i] as Stroke];
  }
  return out;
}

/** Place a unit-box drawing on a phone-sized canvas (pixels), at `size` px and offset (x, y). */
export function place(strokes: readonly Stroke[], size: number, x: number, y: number): Stroke[] {
  return strokes.map((stroke) => stroke.map((pt) => p(pt.x * size + x, pt.y * size + y)));
}

/**
 * `samples` hand-drawn copies per shape, encoded like the phone sends them. They take turns over the base
 * drawing and its variants (`synthetics`), so with enough samples every way of drawing a shape is in there.
 */
export function syntheticTemplates(seed: number, samples: number, v: Variation = HAND_DRAWN): Record<ShapeId, Glyph[]> {
  const out = {} as Record<ShapeId, Glyph[]>;
  SHAPE_IDS.forEach((shape, index) => {
    // One stream per shape: adding a shape or a variant does not reshuffle every other shape's samples.
    const random = seededRandom(seed * 1009 + index * 7919);
    const forms = synthetics(shape);
    out[shape] = Array.from({ length: samples }, (_, i) =>
      encodeGlyph(place(vary(forms[i % forms.length] as Stroke[], random, v), 300, 40, 20)),
    );
  });
  return out satisfies TemplateSet;
}
