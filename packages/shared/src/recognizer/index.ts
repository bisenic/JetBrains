import { decodeGlyph, pathLength, type Stroke } from '../glyph';
import { GLYPH_MAX_STROKES, type Glyph, type ShapeId } from '../protocol';
import { decoyTemplates } from './decoys';
import { cloudMatch, makeCloud, weightSum, type Cloud } from './qpoint';

export { checkDrawing, isTooSmall, type CanvasSize, type DrawingRejection, type DrawingRules } from './drawing';
export { formatTemplateFile } from './format';

/**
 * Shape recognizer: $Q point clouds (see `qpoint.ts`), GAME_DESIGN §4 and §8.
 * The same module runs on the phone (instant feedback) and on the server (the authoritative score).
 */

/** Samples per shape, as stored in `data/templates/<shape>.json`. */
export type TemplateSet = Partial<Record<ShapeId, Glyph[]>>;

export interface ScoreOptions {
  /** `event.scoring.difficulties[difficulty].fizzleBelow`. */
  fizzleBelow: number;
  /** `event.scoring.otherShapeCap`. */
  otherShapeCap: number;
  /** `event.scoring.ease`: the score curve, see `easeScore`. 1 (the default) is the raw recognizer score. */
  ease?: number;
}

export interface ScoreResult {
  /** 0..100 */
  score: number;
  fizzle: boolean;
}

export interface Recognizer {
  /**
   * How well `glyph` matches `targetShape`. Capped at `otherShapeCap` when it is closer to another of
   * `characterShapes`, and a fizzle when it is closer to one of the target's decoys (`decoys.ts`). A glyph with too many strokes, too few points or no templates to compare with
   * scores 0 and fizzles.
   */
  score(glyph: Glyph, targetShape: ShapeId, characterShapes: readonly ShapeId[], options: ScoreOptions): ScoreResult;
}

/**
 * How a match distance becomes a score. These tune the recognizer itself, not the game balance (that is
 * `event.scoring`), so they live here; recalibrate them when the recorded templates change.
 */
export interface RecognizerTuning {
  /** Points per cloud ($Q's default is 32). */
  points: number;
  /** A stroke counts as at least this share of the total ink, so a dot keeps a few points. */
  minStrokeShare: number;
  /** RMS distance (in drawing sizes) at or below which the score is 100. */
  perfectDistance: number;
  /** RMS distance at or above which the score is 0. Linear in between. */
  zeroDistance: number;
  /**
   * Added to the RMS distance per stroke of difference between the drawing and a template. Pure $Q
   * ignores strokes, which lets a lone `|` pass as `||`. Templates with other stroke counts still match,
   * so record the variants people really draw (e.g. a one-stroke `$`) with /calibrate.
   */
  strokeMismatch: number;
  /** A glyph with fewer raw points than this is a tap, not a drawing. */
  minPoints: number;
  /**
   * Every template is also matched tilted by these angles (degrees), so a drawing leaning a little still
   * scores. Keep them small: the recognizer must stay direction sensitive (`>>` is not `<<`).
   */
  tiltsDeg: readonly number[];
  /**
   * Added to the RMS distance per unit of difference in straightness (see `straightness`) beyond
   * `curveSlack`. Point clouds alone forgive a bent line: without this two curved lines pass as `||`, and
   * `||` drawn far apart passes as `( )`.
   */
  curveMismatch: number;
  /** Straightness difference that costs nothing: a normal hand wobble. */
  curveSlack: number;
  /**
   * A decoy (`decoys.ts`) only turns a drawing into a fizzle when it is closer than the target by at least this
   * RMS distance, so a borderline real drawing keeps its score.
   */
  decoyMargin: number;
}

export const DEFAULT_TUNING: Readonly<RecognizerTuning> = {
  points: 32,
  minStrokeShare: 0.2,
  perfectDistance: 0.03,
  zeroDistance: 0.16,
  strokeMismatch: 0.04,
  minPoints: 8,
  tiltsDeg: [-10, 10],
  curveMismatch: 0.6,
  curveSlack: 0.03,
  decoyMargin: 0.005,
};

/** RMS distance -> 0..100 (whole numbers). */
export function distanceToScore(distance: number, tuning: Readonly<RecognizerTuning> = DEFAULT_TUNING): number {
  const { perfectDistance, zeroDistance } = tuning;
  if (!(distance < zeroDistance)) return 0;
  if (distance <= perfectDistance) return 100;
  return Math.round((100 * (zeroDistance - distance)) / (zeroDistance - perfectDistance));
}

/**
 * Bends a 0..100 score upwards: `100 * (score / 100) ^ ease`. With ease < 1 a rough drawing (made without
 * looking at the phone) still gets a good number, while 0 stays 0 and 100 stays 100, and the order of
 * scores never changes.
 */
export function easeScore(score: number, ease = 1): number {
  if (ease === 1 || score <= 0) return score;
  return Math.round(100 * Math.pow(Math.min(score, 100) / 100, ease));
}

interface Sample {
  cloud: Cloud;
  strokes: number;
  straightness: number;
}

/**
 * How straight the strokes are, 0..1: the distance from each stroke's start to its end, summed, over the
 * ink actually drawn. 1 = only straight lines; a half circle is ~0.64; a closed loop or a dot adds nothing.
 */
function straightness(strokes: readonly Stroke[]): number {
  let chords = 0;
  let ink = 0;
  for (const stroke of strokes) {
    const first = stroke[0];
    const last = stroke[stroke.length - 1];
    if (!first || !last) continue;
    chords += Math.hypot(last.x - first.x, last.y - first.y);
    ink += pathLength(stroke);
  }
  return ink > 0 ? chords / ink : 1;
}

function tilt(strokes: readonly Stroke[], degrees: number): Stroke[] {
  if (degrees === 0) return strokes as Stroke[];
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return strokes.map((stroke) => stroke.map(({ x, y }) => ({ x: x * cos - y * sin, y: x * sin + y * cos })));
}

/** Null when the glyph cannot be scored at all (too many strokes, a tap, every point in one place). */
function toSample(glyph: Glyph, tuning: Readonly<RecognizerTuning>, tiltDeg = 0): Sample | null {
  if (glyph.strokes.length === 0 || glyph.strokes.length > GLYPH_MAX_STROKES) return null;
  const strokes: Stroke[] = tilt(decodeGlyph(glyph), tiltDeg);
  const points = strokes.reduce((sum, stroke) => sum + stroke.length, 0);
  if (points < tuning.minPoints) return null;
  const cloud = makeCloud(strokes, tuning.points, tuning.minStrokeShare);
  return cloud ? { cloud, strokes: strokes.length, straightness: straightness(strokes) } : null;
}

const REJECTED: ScoreResult = { score: 0, fizzle: true };

let builtInDecoys: TemplateSet | undefined;
/** The decoys of `decoys.ts`, built once per process. */
function defaultDecoys(): TemplateSet {
  builtInDecoys ??= decoyTemplates();
  return builtInDecoys;
}

/**
 * `decoys`: per shape, drawings that must NOT count as that shape (default: `decoys.ts`). A drawing closer to
 * one of them than to its target fizzles. Pass `{}` for none.
 */
export function createRecognizer(
  templates: TemplateSet,
  tuning: Partial<RecognizerTuning> = {},
  decoys: TemplateSet = defaultDecoys(),
): Recognizer {
  const settings: RecognizerTuning = { ...DEFAULT_TUNING, ...tuning };
  const weights = weightSum(settings.points);
  const build = (set: TemplateSet): Map<ShapeId, Sample[]> => {
    const out = new Map<ShapeId, Sample[]>();
    for (const [shape, glyphs] of Object.entries(set) as [ShapeId, Glyph[] | undefined][]) {
      const built = (glyphs ?? [])
        .flatMap((glyph) => [0, ...settings.tiltsDeg].map((degrees) => toSample(glyph, settings, degrees)))
        .filter((s): s is Sample => s !== null);
      if (built.length > 0) out.set(shape, built);
    }
    return out;
  };
  const samples = build(templates);
  const decoySamples = build(decoys);

  /**
   * Smallest RMS distance (plus the stroke and curve penalties) from `candidate` to any sample of `shape`, or `limit`
   * when none is closer. Each $Q match gets the largest raw distance that could still win, so hopeless
   * samples are abandoned early.
   */
  const nearest = (candidate: Sample, shape: ShapeId, limit: number, pool = samples): number => {
    let best = limit;
    for (const sample of pool.get(shape) ?? []) {
      const curve = Math.max(0, Math.abs(sample.straightness - candidate.straightness) - settings.curveSlack);
      const penalty =
        settings.strokeMismatch * Math.abs(sample.strokes - candidate.strokes) + settings.curveMismatch * curve;
      const room = best - penalty;
      if (room <= 0) continue;
      const raw = cloudMatch(candidate.cloud, sample.cloud, room === Infinity ? Infinity : room * room * weights);
      best = Math.min(best, Math.sqrt(raw / weights) + penalty);
    }
    return best;
  };

  return {
    score(glyph, targetShape, characterShapes, options) {
      if (!samples.has(targetShape)) return REJECTED;
      const candidate = toSample(glyph, settings);
      if (!candidate) return REJECTED;

      const target = nearest(candidate, targetShape, Infinity);
      let score = easeScore(distanceToScore(target, settings), options.ease);
      // Closer to something it must not be (a mirrored `λ`, a straight `~`, `( )` for `{ }`...): a fizzle.
      if (nearest(candidate, targetShape, target, decoySamples) < target - settings.decoyMargin) {
        score = Math.min(score, Math.max(0, options.fizzleBelow - 1));
      }
      for (const other of characterShapes) {
        if (other === targetShape) continue;
        // Only a sample strictly closer than the target matters.
        if (nearest(candidate, other, target) < target) {
          score = Math.min(score, options.otherShapeCap);
          break;
        }
      }
      return { score, fizzle: score < options.fizzleBelow };
    },
  };
}
