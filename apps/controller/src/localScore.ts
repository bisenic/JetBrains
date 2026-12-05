import type { Glyph, ShapeId } from '@sb/shared';

/**
 * TODO(lead): swap this placeholder for the real recognizer once T2 is merged:
 *
 *   import { createRecognizer } from '@sb/shared';
 *   const recognizer = createRecognizer(templates);
 *   return recognizer.score(glyph, targetShape);
 *
 * This is the ONLY place that produces `localScore`. The server re-scores every drawing and its score is
 * authoritative; `localScore` is a fallback / instant feedback value.
 */
export function localScore(_glyph: Glyph, _targetShape: ShapeId): number {
  return 70;
}
