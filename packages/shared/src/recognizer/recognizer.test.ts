import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadGameData, loadTemplates } from '../node';
import { decodeGlyph, encodeGlyph, type Stroke } from '../glyph';
import { SHAPE_IDS, type Glyph, type ShapeId } from '../protocol';
import { checkDrawing, createRecognizer, distanceToScore, easeScore, isTooSmall, type ScoreOptions } from './index';
import { cloudMatch, makeCloud } from './qpoint';
import { HAND_DRAWN, place, seededRandom, SYNTHETIC_SHAPES, SYNTHETIC_VARIANTS, synthetics, syntheticTemplates, vary } from './synthetic';

const DATA_DIR = fileURLToPath(new URL('../../../../data', import.meta.url));
const event = loadGameData(DATA_DIR).event;
const normal: ScoreOptions = {
  fizzleBelow: event.scoring.difficulties.normal.fizzleBelow,
  otherShapeCap: event.scoring.otherShapeCap,
};

/** 5 per shape, or one per way of drawing it (base + variants) when there are more. */
const perShape = (shape: ShapeId): number => Math.max(5, synthetics(shape).length);
const allTemplates = syntheticTemplates(1, Math.max(...SHAPE_IDS.map(perShape)));
const templates = Object.fromEntries(
  SHAPE_IDS.map((shape) => [shape, allTemplates[shape].slice(0, perShape(shape))]),
) as Record<ShapeId, Glyph[]>;
const recognizer = createRecognizer(templates);
/** Fresh hand-drawn variants, never seen as templates. */
const candidates = syntheticTemplates(2, 10);

/** Score against one shape only (no "closer to another shape" cap). */
const scoreAlone = (glyph: Glyph, shape: ShapeId): number => recognizer.score(glyph, shape, [shape], normal).score;

/** Template copy moved and resized on the canvas, re-encoded the way the phone does it. */
const moved = (glyph: Glyph, size: number, x: number, y: number): Glyph =>
  encodeGlyph(place(decodeGlyph(glyph), size, x, y));

describe('$Q cloud', () => {
  it('has exactly n points, centred on the origin', () => {
    const cloud = makeCloud(SYNTHETIC_SHAPES.bang, 32, 0.2);
    expect(cloud?.n).toBe(32);
    const mean = (values: Float64Array): number => values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean(cloud?.xs ?? new Float64Array())).toBeCloseTo(0, 9);
    expect(mean(cloud?.ys ?? new Float64Array())).toBeCloseTo(0, 9);
  });

  it('keeps a dot: `?` is not a bare hook', () => {
    const mark = makeCloud(SYNTHETIC_SHAPES.try, 32, 0.2);
    const hook = makeCloud([SYNTHETIC_SHAPES.try[0] as Stroke], 32, 0.2);
    if (!mark || !hook) throw new Error('no cloud');
    expect(cloudMatch(mark, mark)).toBe(0);
    expect(cloudMatch(mark, hook)).toBeGreaterThan(0.5); // without the dot points it would be ~0
  });

  it('is zero for the same cloud and ignores stroke order and direction', () => {
    const a = makeCloud(SYNTHETIC_SHAPES.lambda, 32, 0.2);
    const b = makeCloud([...SYNTHETIC_SHAPES.lambda].reverse().map((s) => [...s].reverse()), 32, 0.2);
    if (!a || !b) throw new Error('no cloud');
    expect(cloudMatch(a, a)).toBe(0);
    expect(cloudMatch(a, b)).toBeLessThan(0.05);
  });

  it('returns null when there is nothing to match', () => {
    expect(makeCloud([], 32, 0.2)).toBeNull();
    expect(makeCloud([[{ x: 1, y: 1 }]], 32, 0.2)).toBeNull();
  });
});

describe('distanceToScore', () => {
  it('is 100 when close, 0 when far, and falls in between', () => {
    expect(distanceToScore(0)).toBe(100);
    expect(distanceToScore(10)).toBe(0);
    expect(distanceToScore(Number.NaN)).toBe(0);
    const mid = distanceToScore(0.075);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(100);
    expect(distanceToScore(0.06)).toBeGreaterThan(distanceToScore(0.08));
  });
});

describe('recognizer: synthetic templates', () => {
  it.each(SHAPE_IDS)('%s: translated and scaled copies of a template score > 90', (shape) => {
    for (const sample of templates[shape]) {
      for (const [size, x, y] of [
        [120, 0, 0],
        [400, 300, 50],
        [60, 900, 700],
      ] as const) {
        expect(scoreAlone(moved(sample, size, x, y), shape)).toBeGreaterThan(90);
      }
    }
  });

  // Shapes that are almost the same drawing: `?.` vs `?` (only the dot moves), and `||` vs `$` and `λ` (tall,
  // narrow, two long strokes). They belong to different characters, so a player is never asked to tell them
  // apart; the recognizer only has to keep them clearly below the real shape.
  // `∞` and `@` are both loops (Air and Py).
  const LOOK_ALIKES = new Set([
    'safe_call:try',
    'try:safe_call',
    'dollar:bang',
    'bang:dollar',
    'lambda:bang',
    'bang:lambda',
    'loop:at',
    'at:loop',
    'loop:whirl',
    'whirl:loop',
  ]);
  // The very same drawing for two characters: Air's tornado and Py's trap are both an `@`.
  const SAME_DRAWING = new Set(['at:whirl', 'whirl:at']);

  it.each(SHAPE_IDS)('%s: drawings of every other shape score < 50 (look-alikes < 75)', (shape) => {
    for (const other of SHAPE_IDS) {
      if (other === shape || SAME_DRAWING.has(`${other}:${shape}`)) continue;
      const limit = LOOK_ALIKES.has(`${other}:${shape}`) ? 75 : 50;
      for (const glyph of candidates[other]) expect(scoreAlone(glyph, shape), `${other} as ${shape}`).toBeLessThan(limit);
    }
  });

  it.each(SHAPE_IDS)('%s: a drawing always scores higher as its own shape than as any other', (shape) => {
    for (const glyph of candidates[shape]) {
      const own = scoreAlone(glyph, shape);
      for (const other of SHAPE_IDS) {
        if (other === shape || SAME_DRAWING.has(`${shape}:${other}`)) continue;
        expect(scoreAlone(glyph, other), `${shape} as ${other}`).toBeLessThan(own);
      }
    }
  });

  it('forgives a tilted, stretched, wobbly drawing', () => {
    const sloppy = syntheticTemplates(12, 20, { stretch: 0.25, shear: 0.2, rotateDeg: 14, strokeShift: 0.07, wobble: 0.035 });
    const scores = SHAPE_IDS.flatMap((shape) => sloppy[shape].map((glyph) => scoreAlone(glyph, shape)));
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    const fizzled = scores.filter((score) => score < normal.fizzleBelow).length / scores.length;
    expect(mean).toBeGreaterThan(75);
    // 6%, not 5%: the decoys (decoys.ts) make `{ }` and `~` deliberately stricter, and at this much tilt and
    // stretch a few of them start to look like `( )` or a straight line (3 of 360 more than without decoys).
    expect(fizzled).toBeLessThan(0.06);
  });

  it.each(SHAPE_IDS)('%s: new hand-drawn variants are recognized', (shape) => {
    const scores = candidates[shape].map((glyph) => scoreAlone(glyph, shape));
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    expect(mean).toBeGreaterThan(75);
    expect(scores.filter((score) => score >= normal.fizzleBelow).length).toBeGreaterThanOrEqual(scores.length - 1);
  });

  it.each(SHAPE_IDS.filter((shape) => (SYNTHETIC_VARIANTS[shape]?.length ?? 0) > 0))(
    '%s: every way people draw it is recognized against the committed templates',
    (shape) => {
      const fromFiles = createRecognizer(loadTemplates(DATA_DIR));
      const random = seededRandom(31);
      for (const form of synthetics(shape)) {
        const scores = Array.from({ length: 8 }, () =>
          fromFiles.score(encodeGlyph(vary(form, random, HAND_DRAWN)), shape, [shape], normal).score,
        );
        expect(Math.min(...scores), `${shape}: ${JSON.stringify(form[0]?.slice(0, 2))}`).toBeGreaterThanOrEqual(normal.fizzleBelow);
        expect(scores.reduce((a, b) => a + b, 0) / scores.length).toBeGreaterThan(80);
      }
    },
  );

  it('is not rotation invariant: `<-` drawn backwards (`->`) does not count', () => {
    const arrowRight = SYNTHETIC_SHAPES.chan.map((stroke) => stroke.map(({ x, y }) => ({ x: 1 - x, y })));
    expect(scoreAlone(encodeGlyph(arrowRight), 'chan')).toBeLessThan(normal.fizzleBelow);
    expect(scoreAlone(encodeGlyph(SYNTHETIC_SHAPES.chan), 'chan')).toBeGreaterThan(90);
  });

  it('`||`: straight bars shorter than the template, same gap, still score (committed templates)', () => {
    const fromFiles = createRecognizer(loadTemplates(DATA_DIR));
    const bar = (x: number, height: number): Stroke => Array.from({ length: 30 }, (_, i) => ({ x, y: (height * i) / 29 }));
    // Phone pixels: the gap stays 70 px while the bars get shorter, so the drawing gets relatively wider.
    for (const height of [300, 200, 150, 120, 100]) {
      const glyph = encodeGlyph([bar(100, height), bar(170, height)]);
      expect(fromFiles.score(glyph, 'bang', ['bang', 'check'], normal).score, `height ${height}`).toBeGreaterThan(85);
    }
  });

  it('`||`: bent lines score clearly lower than straight ones', () => {
    const fromFiles = createRecognizer(loadTemplates(DATA_DIR));
    const bar = (x: number, bend: number): Stroke =>
      Array.from({ length: 30 }, (_, i) => ({ x: x + bend * Math.sin((Math.PI * i) / 29), y: (300 * i) / 29 }));
    const score = (bend: number): number =>
      fromFiles.score(encodeGlyph([bar(100, bend), bar(170, -bend)]), 'bang', ['bang', 'check'], normal).score;
    expect(score(0)).toBeGreaterThan(95);
    expect(score(8)).toBeGreaterThan(85); // a slightly shaky hand is fine
    expect(score(60)).toBeLessThan(score(0) - 20);
  });

  it('punishes a missing stroke: a lone `|` is a weak `||`', () => {
    const bar = encodeGlyph([SYNTHETIC_SHAPES.bang[0] as Stroke]);
    expect(scoreAlone(bar, 'bang')).toBeLessThan(70);
    expect(scoreAlone(bar, 'bang')).toBeLessThan(scoreAlone(encodeGlyph(SYNTHETIC_SHAPES.bang), 'bang') - 25);
  });

  it('caps the score when the drawing is closer to the other shape of the same character', () => {
    // Leo: `>>` (shr) and `>>>` (ushr).
    const glyph = candidates.ushr[0] as Glyph;
    const result = recognizer.score(glyph, 'shr', ['shr', 'ushr'], normal);
    expect(result.score).toBeLessThanOrEqual(normal.otherShapeCap);
    // A clean `>>` is not capped by `>>>`.
    const clean = recognizer.score(templates.shr[0] as Glyph, 'shr', ['shr', 'ushr'], normal);
    expect(clean.score).toBeGreaterThan(90);
    expect(clean.fizzle).toBe(false);
  });

  it('fizzles below fizzleBelow', () => {
    const glyph = candidates.check[0] as Glyph;
    const result = recognizer.score(glyph, 'tilde', ['tilde', 'at'], normal);
    expect(result.fizzle).toBe(true);
    const lenient = recognizer.score(glyph, 'tilde', ['tilde', 'at'], { ...normal, fizzleBelow: 0 });
    expect(lenient.fizzle).toBe(false);
  });

  it('rejects too many strokes, a tap, and shapes without templates', () => {
    const four: Glyph = { strokes: [...(templates.ushr[0] as Glyph).strokes, [0, 0, 255, 255]] };
    expect(recognizer.score(four, 'ushr', ['ushr'], normal)).toEqual({ score: 0, fizzle: true });
    const tap: Glyph = { strokes: [[128, 128, 128, 128]] };
    expect(recognizer.score(tap, 'bang', ['bang'], normal)).toEqual({ score: 0, fizzle: true });
    const allSame: Glyph = { strokes: [Array.from({ length: 64 }, () => 128)] };
    expect(recognizer.score(allSame, 'bang', ['bang'], normal)).toEqual({ score: 0, fizzle: true });
    const empty = createRecognizer({});
    expect(empty.score(templates.bang[0] as Glyph, 'bang', ['bang'], normal)).toEqual({ score: 0, fizzle: true });
  });

  it('scores in < 2 ms per call (target + 1 other shape, 5 samples each)', () => {
    const random = seededRandom(7);
    const pairs: [ShapeId, ShapeId][] = [
      ['lambda', 'safe_call'],
      ['shr', 'ushr'],
      ['tilde', 'at'],
      ['amp', 'try'],
    ];
    const glyphs = pairs.map(([shape]) => encodeGlyph(vary(SYNTHETIC_SHAPES[shape], random, HAND_DRAWN)));
    const calls = 400;
    const start = performance.now();
    for (let i = 0; i < calls; i += 1) {
      const k = i % pairs.length;
      const [shape, other] = pairs[k] as [ShapeId, ShapeId];
      recognizer.score(glyphs[k] as Glyph, shape, [shape, other], normal);
    }
    const perCall = (performance.now() - start) / calls;
    expect(perCall).toBeLessThan(2);
  });
});

describe('recognizer: data/templates', () => {
  const loaded = loadTemplates(DATA_DIR);

  it('has templates for every shape', () => {
    for (const shape of SHAPE_IDS) expect(loaded[shape]?.length ?? 0, shape).toBeGreaterThan(0);
  });

  it('recognizes fresh drawings of every shape against the committed templates', () => {
    const fromFiles = createRecognizer(loaded);
    for (const shape of SHAPE_IDS) {
      const scores = (candidates[shape] ?? []).map((g) => fromFiles.score(g, shape, [shape], normal).score);
      const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
      expect(mean, shape).toBeGreaterThan(75);
    }
  });
});

describe('loadTemplates', () => {
  it('names a broken template file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sb-templates-'));
    try {
      mkdirSync(join(dir, 'templates'));
      writeFileSync(join(dir, 'templates', 'bang.json'), JSON.stringify({ shape: 'check', samples: [] }));
      writeFileSync(join(dir, 'templates', 'tilde.json'), JSON.stringify({ shape: 'tilde', samples: [{ strokes: [[300]] }] }));
      expect(() => loadTemplates(dir)).toThrow(/tilde\.json: samples\.0[\s\S]*bang\.json: "shape" is "check"/);
      writeFileSync(join(dir, 'templates', 'bang.json'), '{ nope');
      expect(() => loadTemplates(dir)).toThrow(/bang\.json: not valid JSON/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('treats a missing file as "no templates yet"', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sb-templates-'));
    try {
      expect(loadTemplates(dir)).toEqual({});
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('checkDrawing / isTooSmall', () => {
  const canvas = { width: 800, height: 400 };
  const rules = { minBoxPct: event.drawing.minBoxPct, maxStrokes: event.drawing.maxStrokes };
  const big = place(SYNTHETIC_SHAPES.lambda, 200, 100, 100);
  const tiny = place(SYNTHETIC_SHAPES.lambda, 30, 100, 100);

  it('measures the box against the shorter canvas side', () => {
    expect(isTooSmall(big, canvas, 0.15)).toBe(false);
    expect(isTooSmall(tiny, canvas, 0.15)).toBe(true); // 30 px < 15% of 400 px
    expect(isTooSmall([], canvas, 0.15)).toBe(true);
  });

  it('names the first rule a drawing breaks', () => {
    expect(checkDrawing(big, canvas, rules)).toBeNull();
    expect(checkDrawing([], canvas, rules)).toBe('empty');
    expect(checkDrawing([[], []], canvas, rules)).toBe('empty');
    expect(checkDrawing([...big, ...big], canvas, rules)).toBe('too_many_strokes');
    expect(checkDrawing([[{ x: 5, y: 5 }]], canvas, rules)).toBe('too_few_points');
    expect(checkDrawing(tiny, canvas, rules)).toBe('too_small');
  });
});

describe('easeScore', () => {
  it('lifts rough scores, keeps 0, 100 and the order', () => {
    expect(easeScore(60)).toBe(60);
    expect(easeScore(0, 0.7)).toBe(0);
    expect(easeScore(100, 0.7)).toBe(100);
    expect(easeScore(60, 0.7)).toBeGreaterThan(60);
    expect(easeScore(50, 0.7)).toBeLessThan(easeScore(70, 0.7));
  });
});

/** Playtest reports: drawings that passed but must not, and real ones that must keep passing. */
describe('recognizer: decoys (committed templates, real event settings)', () => {
  const fromFiles = createRecognizer(loadTemplates(DATA_DIR));
  const live: ScoreOptions = { ...normal, ease: event.scoring.ease };
  const pt = (x: number, y: number): { x: number; y: number } => ({ x, y });
  const seg = (...c: [number, number][]): Stroke =>
    c.flatMap(([x, y], i) => {
      if (i === 0) return [pt(x, y)];
      const [px, py] = c[i - 1] as [number, number];
      return Array.from({ length: 20 }, (_, s) => pt(px + ((x - px) * (s + 1)) / 20, py + ((y - py) * (s + 1)) / 20));
    });
  const bow = (cx: number, rx: number, from: number, to: number): Stroke =>
    Array.from({ length: 25 }, (_, i) => {
      const a = ((from + ((to - from) * i) / 24) * Math.PI) / 180;
      return pt(cx + rx * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
    });
  const wave = (amp: number): Stroke => Array.from({ length: 41 }, (_, i) => pt(i / 40, 0.5 - amp * Math.sin((2 * Math.PI * i) / 40)));
  const passRate = (form: Stroke[], shape: ShapeId, shapes: ShapeId[], seed: number): number => {
    const random = seededRandom(seed);
    const runs = Array.from({ length: 20 }, () =>
      fromFiles.score(encodeGlyph(place(vary(form, random, HAND_DRAWN), 300, 40, 20)), shape, shapes, live),
    );
    return runs.filter((r) => !r.fizzle).length / runs.length;
  };

  const kodee: ShapeId[] = ['lambda', 'safe_call'];
  it.each([
    ['mirrored λ', [seg([0.8, 0], [0.2, 1]), seg([0.5, 0.5], [0.8, 1])]],
    ['mirrored λ with a hook', [seg([0.85, 0.05], [0.7, 0], [0.15, 1]), seg([0.48, 0.45], [0.85, 1])]],
    ['λ turned upside down', [seg([0.8, 1], [0.2, 0]), seg([0.5, 0.5], [0.8, 0])]],
    ['X', [seg([0.1, 0], [0.9, 1]), seg([0.7, 0.1], [0.2, 0.95])]],
    ['lopsided X', [seg([0.2, 0], [0.8, 1]), seg([0.9, 0.2], [0.1, 0.8])]],
  ] as [string, Stroke[]][])('Kodee: %s is not a λ', (_, form) => {
    expect(passRate(form, 'lambda', kodee, 3)).toBe(0);
  });

  it('Py: a straight line (flat or sloped) is not a `~`, a gentle wave is', () => {
    for (const form of [[seg([0, 0.5], [1, 0.5])], [seg([0, 0.6], [1, 0.4])], [wave(0.02)]]) {
      expect(passRate(form, 'tilde', ['tilde', 'at'], 4)).toBeLessThanOrEqual(0.05);
    }
    expect(passRate([wave(0.08)], 'tilde', ['tilde', 'at'], 4)).toBeGreaterThanOrEqual(0.9);
  });

  it('Storm: `( )` and `[ ]` are not `{ }`', () => {
    const forms: Stroke[][] = [
      [bow(0.35, 0.2, 90, 270), bow(0.65, 0.2, -90, 90)],
      [bow(0.2, 0.15, 90, 270), bow(0.8, 0.15, -90, 90)],
      [seg([0.35, 0], [0.2, 0], [0.2, 1], [0.35, 1]), seg([0.65, 0], [0.8, 0], [0.8, 1], [0.65, 1])],
    ];
    for (const form of forms) expect(passRate(form, 'braces', ['braces', 'dollar'], 5)).toBeLessThanOrEqual(0.05);
  });

  it('Grip: `[` and `C` are not `Σ`, a Σ with a shallow middle point is', () => {
    for (const form of [[seg([0.8, 0], [0.1, 0], [0.1, 1], [0.85, 1])], [seg([0.9, 0.1], [0.15, 0], [0.15, 1], [0.9, 0.9])]]) {
      expect(passRate(form, 'sigma', ['sigma', 'empty_set'], 6)).toBe(0);
    }
    expect(passRate([seg([0.8, 0], [0.1, 0], [0.4, 0.5], [0.1, 1], [0.85, 1])], 'sigma', ['sigma', 'empty_set'], 6)).toBe(1);
  });

  it('Gopher: `<-` passes however the head and shaft are drawn', () => {
    const shaft = seg([0.02, 0.5], [1, 0.5]);
    const styles: Stroke[][] = [
      [seg([0, 0.5], [0.35, 0.2]), seg([0, 0.5], [0.35, 0.8]), shaft],
      [seg([1, 0.5], [0, 0.5], [0.35, 0.2]), seg([0, 0.5], [0.35, 0.8])],
      [seg([0.4, 0.35], [0, 0.5], [0.4, 0.65]), shaft],
      [seg([0.3, 0.05], [0, 0.5], [0.3, 0.95]), shaft],
      [seg([0.3, 0.1], [0, 0.55], [0.38, 0.75]), seg([0.02, 0.55], [1, 0.3])],
    ];
    for (const form of styles) expect(passRate(form, 'chan', ['chan', 'go'], 7)).toBe(1);
  });

  it('real drawings of every shape still pass', () => {
    for (const shape of SHAPE_IDS) {
      for (const form of synthetics(shape)) expect(passRate(form, shape, [shape], 8), shape).toBeGreaterThanOrEqual(0.9);
    }
  });
});
