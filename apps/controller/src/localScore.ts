import { createRecognizer, type Glyph, type ShapeId, type TemplateSet } from '@sb/shared';
import { characterOf, event } from './data';
import type { CharacterId } from '@sb/shared';

// Every data/templates/<shape>.json, bundled at build time (plain JSON, no zod in the phone bundle).
const files = import.meta.glob<{ shape: ShapeId; samples: Glyph[] }>('../../../data/templates/*.json', {
  eager: true,
  import: 'default',
});
const templates: TemplateSet = {};
for (const file of Object.values(files)) templates[file.shape] = file.samples;

const recognizer = createRecognizer(templates);

/**
 * The phone's own score, with the same recognizer and templates as the server. It is only sent along as
 * `localScore`; the server re-scores every drawing and its `drawResult` is what the player sees.
 */
export function localScore(glyph: Glyph, targetShape: ShapeId, characterId: CharacterId): number {
  const character = characterOf(characterId);
  const shapes = character ? [character.base, character.boost] : [targetShape];
  const { scoring, difficulty } = event;
  return recognizer.score(glyph, targetShape, shapes, {
    fizzleBelow: scoring.difficulties[difficulty].fizzleBelow,
    otherShapeCap: scoring.otherShapeCap,
    ease: scoring.ease,
  }).score;
}
