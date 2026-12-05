import { z } from 'zod';
import { CHARACTER_IDS, ITEM_IDS, MODE_IDS, PICKUP_IDS, SHAPE_IDS } from '../protocol';
import {
  DATA_FILES,
  attackSchema,
  characterSchema,
  eventSchema,
  itemsFileSchema,
  modeSchema,
  pickupsFileSchema,
  tipSchema,
  type EventConfig,
  type GameData,
  type RawGameData,
} from './schema';

/** Thrown with every problem found, one per line as `file: path: message`. */
export class DataError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid game data (${problems.length} problem${problems.length === 1 ? '' : 's'}):\n  ${problems.join('\n  ')}`);
    this.name = 'DataError';
  }
}

function check<T>(file: string, schema: z.ZodType<T>, raw: unknown, problems: string[]): T | undefined {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
    problems.push(`${file}: ${path}: ${issue.message}`);
  }
  return undefined;
}

/** Array of rows with a unique key -> record that has every id exactly once. */
function index<Id extends string, Row>(
  file: string,
  rows: readonly Row[],
  ids: readonly Id[],
  key: (row: Row) => Id,
  problems: string[],
): Record<Id, Row> {
  const out = {} as Record<Id, Row>;
  for (const row of rows) {
    const id = key(row);
    if (id in out) problems.push(`${file}: "${id}" is defined twice`);
    out[id] = row;
  }
  for (const id of ids) if (!(id in out)) problems.push(`${file}: "${id}" is missing`);
  return out;
}

/** Validate only `event.json` (the admin panel saves it live). */
export function parseEvent(raw: unknown): EventConfig {
  const problems: string[] = [];
  const event = check(DATA_FILES.event, eventSchema, raw, problems);
  if (!event) throw new DataError(problems);
  return event;
}

/**
 * Validate all the data files and the links between them. Throws a `DataError` listing every
 * problem, so a typo in a JSON file stops the server at start instead of breaking a round.
 */
export function parseGameData(raw: RawGameData): GameData {
  const problems: string[] = [];
  const characters = check(DATA_FILES.characters, z.array(characterSchema), raw.characters, problems);
  const attacks = check(DATA_FILES.attacks, z.array(attackSchema), raw.attacks, problems);
  const pickups = check(DATA_FILES.pickups, pickupsFileSchema, raw.pickups, problems);
  const items = check(DATA_FILES.items, itemsFileSchema, raw.items, problems);
  const modes = check(DATA_FILES.modes, z.array(modeSchema), raw.modes, problems);
  const event = check(DATA_FILES.event, eventSchema, raw.event, problems);
  const tips = check(DATA_FILES.tips, z.array(tipSchema), raw.tips, problems);
  if (!characters || !attacks || !pickups || !items || !modes || !event || !tips) throw new DataError(problems);

  const data: GameData = {
    characters: index(DATA_FILES.characters, characters, CHARACTER_IDS, (c) => c.id, problems),
    attacks: index(DATA_FILES.attacks, attacks, SHAPE_IDS, (a) => a.shape, problems),
    pickups: { ...pickups, items: index(DATA_FILES.pickups, pickups.items, PICKUP_IDS, (p) => p.id, problems) },
    items: { ...items, items: index(DATA_FILES.items, items.items, ITEM_IDS, (i) => i.id, problems) },
    modes: index(DATA_FILES.modes, modes, MODE_IDS, (m) => m.id, problems),
    event,
    tips,
  };

  // Every character owns exactly its base and boost attack, and every attack has an owner.
  for (const character of characters) {
    for (const slot of ['base', 'boost'] as const) {
      const attack = data.attacks[character[slot]];
      if (!attack) continue; // already reported as missing
      if (attack.character !== character.id || attack.slot !== slot) {
        problems.push(
          `${DATA_FILES.characters}: ${character.id}.${slot} is "${character[slot]}", but ${DATA_FILES.attacks} ` +
            `says that shape is the ${attack.slot} attack of ${attack.character}`,
        );
      }
    }
  }
  for (const attack of attacks) {
    const owner = data.characters[attack.character];
    if (owner && owner[attack.slot] !== attack.shape) {
      problems.push(`${DATA_FILES.attacks}: ${attack.shape} is not the ${attack.slot} shape of ${attack.character}`);
    }
  }

  for (const [list, name] of [
    [event.enabledModes, 'enabledModes'],
    [event.enabledCharacters, 'enabledCharacters'],
  ] as const) {
    if (new Set<string>(list).size !== list.length) problems.push(`${DATA_FILES.event}: ${name} has duplicates`);
  }

  const tipped = new Set(tips.map((tip) => `${tip.kind}:${tip.ref}`));
  for (const id of CHARACTER_IDS) {
    if (!tipped.has(`character:${id}`)) problems.push(`${DATA_FILES.tips}: no tip for character "${id}"`);
  }
  for (const id of PICKUP_IDS) {
    if (!tipped.has(`pickup:${id}`)) problems.push(`${DATA_FILES.tips}: no tip for pickup "${id}"`);
  }

  if (problems.length > 0) throw new DataError(problems);
  return data;
}
