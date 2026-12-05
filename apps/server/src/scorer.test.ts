import { describe, expect, it } from 'vitest';
import { loadTemplates } from '@sb/shared/node';
import { dataDir } from './data';
import { recognizerScorer } from './scorer';

const templates = loadTemplates(dataDir());
const score = recognizerScorer(templates);
const base = { shapes: ['lambda', 'safe_call'] as const, fizzleBelow: 40, otherShapeCap: 50 };

describe('recognizerScorer', () => {
  it('scores a recorded template of the target shape as a hit, whatever the phone claims', () => {
    const glyph = templates.lambda?.[0];
    expect(glyph).toBeDefined();
    if (!glyph) return;
    const result = score({ ...base, glyph, target: 'lambda', localScore: 0 });
    expect(result.score).toBeGreaterThan(90);
    expect(result.fizzle).toBe(false);
  });

  it('ignores a high localScore for a drawing of the wrong shape', () => {
    const glyph = templates.tilde?.[0];
    expect(glyph).toBeDefined();
    if (!glyph) return;
    const result = score({ ...base, glyph, target: 'lambda', localScore: 100 });
    expect(result.score).toBeLessThan(50);
    expect(result.fizzle).toBe(true);
  });
});
