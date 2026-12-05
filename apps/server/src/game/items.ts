import type { GameData, ItemId } from '@sb/shared';

/**
 * Stackable items (Bug Swarm drops, `data/items.json`). This file is the one place that says what an item's
 * `params` mean: a bag of items in, one set of numbers out. The world reads only `ItemStats`.
 * Every copy of an item adds its effect again, except `shield`, which multiplies (so resist never reaches 100%).
 */
export interface ItemStats {
  /** Multiplies all damage the holder deals (knife). */
  dmgMult: number;
  /** Multiplies all damage the holder takes (shield). */
  takenMult: number;
  /** Multiplies the holder's base max HP (apple). */
  maxHpMult: number;
  /** Multiplies move speed (winged boots). */
  speedMult: number;
  /** Multiplies the time between two shots (boxing gloves): 1 / (1 + attack speed bonus). */
  intervalMult: number;
  /** Share of the damage dealt that comes back as HP (vampire fangs). */
  lifesteal: number;
  /** A direct hit deals this share of the target's max HP on top (baseball bat). */
  targetMaxHpPct: number;
  /** Chance that a bug the holder squashes leaves a healing orb (clover). */
  orbChance: number;
  /** Chance that an item drop is two items (cardboard box). */
  doubleDropChance: number;
  /** Heal `hp` every `tickMs` after standing still for `stillMs` (tent). */
  regen: { stillMs: number; tickMs: number; hp: number } | null;
  /** Auto-fired piercing shot at the nearest enemy (rocket). */
  rocket: { dmg: number; intervalMs: number; rangeM: number; speedMps: number; radiusM: number } | null;
}

export const NO_ITEMS: ItemStats = {
  dmgMult: 1,
  takenMult: 1,
  maxHpMult: 1,
  speedMult: 1,
  intervalMult: 1,
  lifesteal: 0,
  targetMaxHpPct: 0,
  orbChance: 0,
  doubleDropChance: 0,
  regen: null,
  rocket: null,
};

type Items = GameData['items']['items'];

export function itemStats(items: Items, bag: ReadonlyMap<ItemId, number>): ItemStats {
  if (bag.size === 0) return NO_ITEMS;
  const n = (id: ItemId): number => bag.get(id) ?? 0;
  const p = (id: ItemId, key: string): number => items[id].params[key] ?? 0;
  const tent = n('tent');
  const rocket = n('rocket');
  return {
    dmgMult: 1 + n('knife') * p('knife', 'dmgPct'),
    takenMult: (1 - p('shield', 'resistPct')) ** n('shield'),
    maxHpMult: 1 + n('apple') * p('apple', 'maxHpPct'),
    speedMult: 1 + n('winged_boots') * p('winged_boots', 'speedPct'),
    intervalMult: 1 / (1 + n('boxing_gloves') * p('boxing_gloves', 'attackSpeedPct')),
    lifesteal: n('vampire_fangs') * p('vampire_fangs', 'lifestealPct'),
    targetMaxHpPct: n('baseball_bat') * p('baseball_bat', 'targetMaxHpPct'),
    orbChance: Math.min(1, n('clover') * p('clover', 'orbChance')),
    doubleDropChance: Math.min(1, n('cardboard_box') * p('cardboard_box', 'doubleDropChance')),
    regen: tent > 0 ? { stillMs: p('tent', 'stillMs'), tickMs: Math.max(50, p('tent', 'tickMs')), hp: tent * p('tent', 'healHp') } : null,
    rocket:
      rocket > 0
        ? {
            dmg: rocket * p('rocket', 'dmg'),
            intervalMs: Math.max(50, p('rocket', 'intervalMs')),
            rangeM: p('rocket', 'rangeM'),
            speedMps: p('rocket', 'speedMps'),
            radiusM: p('rocket', 'radiusM'),
          }
        : null,
  };
}

/** What a healing orb restores to the player who takes it: a flat amount plus a share of their max HP. */
export function orbHeal(items: Items, maxHp: number): number {
  const { orbHealHp = 0, orbHealMaxHpPct = 0 } = items.clover.params;
  return orbHealHp + maxHp * orbHealMaxHpPct;
}

/** A random item id by `weight`. */
export function rollItem(items: Items, rng: () => number): ItemId {
  const all = Object.values(items);
  let left = rng() * all.reduce((sum, item) => sum + item.weight, 0);
  for (const item of all) {
    left -= item.weight;
    if (left < 0) return item.id;
  }
  return (all[all.length - 1] ?? items.knife).id;
}

/**
 * Bug kills until a player's next item: a random whole number in `killsMin`..`killsMax`, stretched as the
 * waves grow (`spawnScale` = bugs in the current wave / bugs in the first wave) by `spawnScaling`.
 */
export function rollKillsToItem(drops: GameData['items']['drops'], spawnScale: number, rng: () => number): number {
  const base = drops.killsMin + Math.floor(rng() * (drops.killsMax - drops.killsMin + 1));
  return Math.max(1, Math.round(base * (1 + (Math.max(1, spawnScale) - 1) * drops.spawnScaling)));
}
