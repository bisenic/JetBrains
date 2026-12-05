import { createRecognizer, type Glyph, type ShapeId, type TemplateSet } from '@sb/shared';

export interface ScoreRequest {
  glyph: Glyph;
  /** The shape the player is supposed to draw right now. */
  target: ShapeId;
  /** All shapes of the player's character (base + boost), for the "closer to another shape" cap. */
  shapes: readonly ShapeId[];
  fizzleBelow: number;
  otherShapeCap: number;
  /** `event.scoring.ease`; leave out for the raw recognizer score. */
  ease?: number;
  /** What the phone computed. Never authoritative once the real recognizer is in. */
  localScore: number;
}

export interface ScoreResult {
  /** 0..100 */
  score: number;
  fizzle: boolean;
}

export type Scorer = (request: ScoreRequest) => ScoreResult;

/**
 * The authoritative scorer: every drawing is re-scored with the shared $Q recognizer against the
 * templates in `data/templates`. The phone's `localScore` is ignored.
 */
export function recognizerScorer(templates: TemplateSet): Scorer {
  const recognizer = createRecognizer(templates);
  return ({ glyph, target, shapes, fizzleBelow, otherShapeCap, ease }) =>
    recognizer.score(glyph, target, shapes, { fizzleBelow, otherShapeCap, ease });
}

/**
 * TESTS ONLY: trusts the phone's own score, so a simulation test can dictate scores. The real server
 * (`index.ts`) always passes `recognizerScorer`.
 */
export const trustPhoneScorer: Scorer = ({ localScore, fizzleBelow }) => {
  const score = Math.max(0, Math.min(100, Math.round(localScore)));
  return { score, fizzle: score < fizzleBelow };
};
