import type { Attack, Character, EventConfig, Item, ItemId, ItemsFile, Mode, ModeId, ShapeId, CharacterId } from '@sb/shared';
// Plain JSON through Vite. Never import `@sb/shared/data` here: it pulls zod and Node APIs into the phone bundle.
import attacksJson from '../../../data/attacks.json';
import charactersJson from '../../../data/characters.json';
import eventJson from '../../../data/event.json';
import itemsJson from '../../../data/items.json';
import modesJson from '../../../data/modes.json';

export const event = eventJson as unknown as EventConfig;
const attacks = attacksJson as unknown as Attack[];
const characters = charactersJson as unknown as Character[];
const modes = modesJson as unknown as Mode[];
const items = (itemsJson as unknown as ItemsFile).items;

export function attackOf(shape: ShapeId): Attack | undefined {
  return attacks.find((attack) => attack.shape === shape);
}

export function characterOf(id: CharacterId): Character | undefined {
  return characters.find((character) => character.id === id);
}

export function itemOf(id: ItemId): Item | undefined {
  return items.find((item) => item.id === id);
}

export function modeOf(id: ModeId): Mode | undefined {
  return modes.find((mode) => mode.id === id);
}

/** What the player draws, e.g. "λ". Falls back to the shape id. */
export function symbolOf(shape: ShapeId): string {
  return attackOf(shape)?.symbol ?? shape;
}
