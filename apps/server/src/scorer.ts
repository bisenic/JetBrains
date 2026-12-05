import type { Glyph, ShapeId } from '@sb/shared';

export interface ScoreRequest {
  glyph: Glyph;
  /** The shape the player is supposed to draw right now. */
  target: ShapeId;
  /** All shapes of the player's character (base + boost), for the "closer to another shape" cap. */
  shapes: readonly ShapeId[];
  fizzleBelow: number;
  otherShapeCap: number;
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
 * TEMPORARY until T2 merges: trusts the phone's own score. The server is supposed to re-score
 * every drawing with the shared $Q recognizer; swap this for `createRecognizer(templates).score`
 * in `app.ts` as soon as `@sb/shared` exports it. Do not ship the booth with this.
 */
export const trustPhoneScorer: Scorer = ({ localScore, fizzleBelow }) => {
  const score = Math.max(0, Math.min(100, Math.round(localScore)));
  return { score, fizzle: score < fizzleBelow };
};
