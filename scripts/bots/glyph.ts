import type { Glyph } from '@sb/shared';
import type { Rng } from './rng';

const clamp = (n: number): number => Math.min(255, Math.max(0, Math.round(n)));

/** Adds up to +-`amplitude` of random jitter to every coordinate. Keeps 0..255 and the stroke / point count. */
export function noisyGlyph(glyph: Glyph, rng: Rng, amplitude = 6): Glyph {
  return {
    strokes: glyph.strokes.map((stroke) => stroke.map((v) => clamp(v + (rng() * 2 - 1) * amplitude))),
  };
}
