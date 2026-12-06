import { encodeGlyph, type Point, type Stroke } from '../glyph';
import type { Glyph, ShapeId } from '../protocol';
import { place, seededRandom, synthetics, vary } from './synthetic';

/**
 * Decoys: drawings that look a bit like a shape but are NOT it. A drawing that is closer to one of its target's
 * decoys than to the target itself fizzles (see `createRecognizer`). Point clouds alone forgive too much: a
 * mirrored `λ` or an `X` is "close enough" to `λ`, a straight line to `~`, `( )` to `{ }` and `[` to `Σ`,
 * because the recognizer otherwise only compares with the character's own two shapes.
 *
 * Unit box, y pointing DOWN, like `synthetic.ts`. Built once, deterministically (seeded), on phone and server.
 */

const p = (x: number, y: number): Point => ({ x, y });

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

function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number): Stroke {
  const steps = Math.max(4, Math.ceil(Math.abs(to - from) / 8));
  const out: Stroke = [];
  for (let s = 0; s <= steps; s += 1) {
    const a = ((from + ((to - from) * s) / steps) * Math.PI) / 180;
    out.push(p(cx + rx * Math.cos(a), cy + ry * Math.sin(a)));
  }
  return out;
}

const mirrorX = (strokes: readonly Stroke[]): Stroke[] => strokes.map((s) => s.map(({ x, y }) => p(1 - x, y)));
const rotate180 = (strokes: readonly Stroke[]): Stroke[] => strokes.map((s) => s.map(({ x, y }) => p(1 - x, 1 - y)));

/** A straight stroke across the box, tilted by `deg` (y down). */
const slanted = (deg: number): Stroke => {
  const t = Math.tan((deg * Math.PI) / 180) / 2;
  return line([0, 0.5 + t], [1, 0.5 - t]);
};

export const DECOY_SHAPES: Readonly<Partial<Record<ShapeId, Stroke[][]>>> = {
  // `λ` drawn the wrong way round, and an `X` (two crossing lines).
  lambda: [
    ...synthetics('lambda').map(mirrorX),
    ...synthetics('lambda').map(rotate180),
    [line([0, 0], [1, 1]), line([1, 0], [0, 1])],
    [line([0.1, 0], [0.9, 1]), line([0.7, 0.1], [0.2, 0.95])],
    [line([0.25, 0], [0.75, 1]), line([0.75, 0], [0.25, 1])],
  ],
  // `~` must wave: a straight line (any small slope) or a single arch is not a tilde.
  tilde: [
    [slanted(0)],
    [slanted(6)],
    [slanted(-6)],
    [slanted(14)],
    [slanted(-14)],
    [arc(0.5, 0.75, 0.5, 0.3, 180, 360)], // ⌒
    [arc(0.5, 0.25, 0.5, 0.3, 180, 0)], // ⌣
  ],
  // `{ }` needs the pointy middle and the hooks: plain round brackets are not braces.
  braces: [
    [arc(0.35, 0.5, 0.2, 0.5, 90, 270), arc(0.65, 0.5, 0.2, 0.5, -90, 90)],
    [arc(0.3, 0.5, 0.12, 0.5, 90, 270), arc(0.7, 0.5, 0.12, 0.5, -90, 90)],
    [arc(0.4, 0.5, 0.3, 0.5, 90, 270), arc(0.6, 0.5, 0.3, 0.5, -90, 90)],
    [line([0.3, 0], [0.15, 0], [0.15, 1], [0.3, 1]), line([0.7, 0], [0.85, 0], [0.85, 1], [0.7, 1])], // [ ]
    [line([0.38, 0], [0.22, 0], [0.22, 1], [0.38, 1]), line([0.62, 0], [0.78, 0], [0.78, 1], [0.62, 1])], // narrow [ ]
  ],
  // `Σ` needs the point in the middle: `[`, a rounded `[` or a `C` is not a sigma.
  sigma: [
    [line([0.8, 0], [0.1, 0], [0.1, 1], [0.85, 1])],
    [line([0.85, 0.05], [0.15, 0], [0.12, 1], [0.9, 0.95])],
    [line([0.85, 0], [0.25, 0], [0.1, 0.15], [0.1, 0.85], [0.25, 1], [0.85, 1])],
    [arc(0.6, 0.5, 0.5, 0.5, 300, 60).reverse()],
  ],
};

/** How many hand-drawn copies of each decoy (besides the clean one): enough to cover wobble, few enough to load fast. */
const COPIES = 3;

/** Every decoy, clean and hand-drawn, encoded like the phone sends them. */
export function decoyTemplates(seed = 7): Partial<Record<ShapeId, Glyph[]>> {
  const out: Partial<Record<ShapeId, Glyph[]>> = {};
  for (const [shape, forms] of Object.entries(DECOY_SHAPES) as [ShapeId, Stroke[][]][]) {
    const random = seededRandom(seed * 131 + shape.length * 17 + shape.charCodeAt(0));
    out[shape] = forms.flatMap((form) => [
      encodeGlyph(place(form, 300, 40, 20)),
      ...Array.from({ length: COPIES }, () => encodeGlyph(place(vary(form, random), 300, 40, 20))),
    ]);
  }
  return out;
}
