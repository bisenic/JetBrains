import { describe, expect, it } from 'vitest';
import {
  boundingBox,
  decodeGlyph,
  dequantize,
  encodeGlyph,
  isValidGlyph,
  normalizeStrokes,
  pathLength,
  quantize,
  resampleStroke,
  type Point,
  type Stroke,
} from './glyph';

const p = (x: number, y: number): Point => ({ x, y });
/** A lambda-like drawing in canvas pixels: two strokes. */
const lambda: Stroke[] = [
  [p(100, 50), p(140, 130), p(180, 210)],
  [p(140, 130), p(110, 170), p(80, 210)],
];
const transform = (strokes: Stroke[], scale: number, dx: number, dy: number): Stroke[] =>
  strokes.map((stroke) => stroke.map(({ x, y }) => p(x * scale + dx, y * scale + dy)));

describe('boundingBox / normalizeStrokes', () => {
  it('finds the box across all strokes', () => {
    expect(boundingBox(lambda)).toEqual({ minX: 80, minY: 50, maxX: 180, maxY: 210, width: 100, height: 160 });
    expect(boundingBox([])).toBeNull();
    expect(boundingBox([[]])).toBeNull();
  });

  it('fits the drawing into 0..1 and keeps its proportions', () => {
    const box = boundingBox(normalizeStrokes(lambda));
    expect(box?.minY).toBeCloseTo(0);
    expect(box?.maxY).toBeCloseTo(1);
    // 100 wide, 160 tall: the short side is centred, not stretched.
    expect(box?.width).toBeCloseTo(100 / 160);
    expect(box?.minX).toBeCloseTo((1 - 100 / 160) / 2);
  });

  it('keeps a flat line flat and puts a dot in the centre', () => {
    const line = normalizeStrokes([[p(10, 7), p(30, 7)]])[0];
    expect(line).toEqual([p(0, 0.5), p(1, 0.5)]);
    expect(normalizeStrokes([[p(42, 42)]])).toEqual([[p(0.5, 0.5)]]);
  });

  it('is translation and scale invariant', () => {
    const a = normalizeStrokes(lambda).flat();
    const b = normalizeStrokes(transform(lambda, 3.5, -400, 220)).flat();
    a.forEach((point, i) => {
      expect(b[i]?.x).toBeCloseTo(point.x);
      expect(b[i]?.y).toBeCloseTo(point.y);
    });
  });
});

describe('resampleStroke', () => {
  it('returns exactly N evenly spaced points and keeps the ends', () => {
    const stroke = [p(0, 0), p(1, 0), p(10, 0), p(10, 10)];
    const out = resampleStroke(stroke, 21);
    expect(out).toHaveLength(21);
    expect(out[0]).toEqual(p(0, 0));
    expect(out[20]).toEqual(p(10, 10));
    for (let i = 1; i < out.length; i += 1) {
      expect(pathLength([out[i - 1] as Point, out[i] as Point])).toBeCloseTo(1, 6);
    }
    expect(out[10]).toEqual(p(10, 0)); // the corner
  });

  it('handles dots, repeated points and empty strokes', () => {
    expect(resampleStroke([], 8)).toEqual([]);
    expect(resampleStroke([p(3, 4)], 4)).toEqual([p(3, 4), p(3, 4), p(3, 4), p(3, 4)]);
    expect(resampleStroke([p(1, 1), p(1, 1), p(1, 1)], 3)).toEqual([p(1, 1), p(1, 1), p(1, 1)]);
    const withDuplicates = resampleStroke([p(0, 0), p(0, 0), p(4, 0), p(4, 0)], 5);
    expect(withDuplicates.map((point) => point.x)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('quantize', () => {
  it('maps 0..1 to 0..255 and clamps', () => {
    expect([quantize(0), quantize(1), quantize(0.5), quantize(-3), quantize(7), quantize(NaN)]).toEqual([
      0, 255, 128, 0, 255, 0,
    ]);
  });

  it('round-trips within half a step', () => {
    for (let i = 0; i <= 1000; i += 1) {
      const value = i / 1000;
      expect(Math.abs(dequantize(quantize(value)) - value)).toBeLessThanOrEqual(0.5 / 255 + 1e-12);
    }
  });
});

describe('encodeGlyph / decodeGlyph', () => {
  it('produces the wire format: uint8 pairs, N points per stroke', () => {
    const glyph = encodeGlyph(lambda);
    expect(glyph.strokes).toHaveLength(2);
    for (const stroke of glyph.strokes) {
      expect(stroke).toHaveLength(64);
      expect(stroke.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)).toBe(true);
    }
    expect(isValidGlyph(glyph)).toBe(true);
    expect(JSON.stringify(glyph).length).toBeLessThan(600);
  });

  it('encodes the same glyph wherever and however big it was drawn', () => {
    expect(encodeGlyph(transform(lambda, 0.37, 900, -50))).toEqual(encodeGlyph(lambda));
  });

  it('decodes back to the normalized drawing', () => {
    const expected = normalizeStrokes(lambda).map((stroke) => resampleStroke(stroke, 32));
    const decoded = decodeGlyph(encodeGlyph(lambda));
    decoded.forEach((stroke, s) =>
      stroke.forEach((point, i) => {
        expect(point.x).toBeCloseTo(expected[s]?.[i]?.x ?? NaN, 2);
        expect(point.y).toBeCloseTo(expected[s]?.[i]?.y ?? NaN, 2);
      }),
    );
  });

  it('drops empty strokes and respects pointsPerStroke', () => {
    const glyph = encodeGlyph([[], [p(0, 0), p(5, 5)], []], 8);
    expect(glyph.strokes).toHaveLength(1);
    expect(glyph.strokes[0]).toHaveLength(16);
    expect(encodeGlyph([])).toEqual({ strokes: [] });
  });
});

describe('isValidGlyph', () => {
  it('rejects anything that is not a well-formed glyph', () => {
    const bad: unknown[] = [
      null,
      'glyph',
      {},
      { strokes: [] },
      { strokes: 'x' },
      { strokes: [[1, 2, 3]] }, // odd length
      { strokes: [[]] },
      { strokes: [[0, 256]] },
      { strokes: [[0, -1]] },
      { strokes: [[0.5, 1]] },
      { strokes: [['0', 1]] },
      { strokes: [[0, 0], [0, 0], [0, 0], [0, 0]] }, // 4 strokes
      { strokes: [Array.from({ length: 130 }, () => 0)] }, // too many points
    ];
    for (const value of bad) expect(isValidGlyph(value), JSON.stringify(value)).toBe(false);
    expect(isValidGlyph({ strokes: [[0, 0, 255, 255]] })).toBe(true);
  });
});
