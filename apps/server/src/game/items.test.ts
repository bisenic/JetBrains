import { describe, expect, it } from 'vitest';
import { HEAL_ORB, ITEM_IDS, type ItemId, type Mode } from '@sb/shared';
import { NO_ITEMS, itemStats, orbHeal, rollItem, rollKillsToItem } from './items';
import { mulberry32 } from './math';
import { createMode } from './modes';
import { GLYPH, LANE_Z, STEP_MS, data, makeWorld, place, run, tap } from './testkit';
import type { Fighter } from './types';
import type { World } from './world';

const { items, drops } = data.items;
const param = (id: ItemId, key: string): number => items[id].params[key] ?? 0;

/** A bug that stands still and never bites, on the swarm team. */
function bug(world: World, id: string, x: number, hp = 20, z = LANE_Z): Fighter {
  const fighter = world.addFighter({
    id,
    name: 'Bug',
    color: '#7bd88f',
    character: { ...data.characters.kodee, hp, speed: 0.0001, maxLoaded: 0 },
    team: 1,
    npc: { contactDmg: 0, hitMs: 1000 },
  });
  fighter.x = x;
  fighter.z = z;
  return fighter;
}

function player(world: World, id = 'a', x = -4): Fighter {
  const fighter = place(world, id, 'leo', x);
  fighter.team = 0;
  return fighter;
}

/** Squash `count` bugs in the name of `killer`, one per tick. */
function squash(world: World, killer: Fighter, count: number): void {
  for (let i = 0; i < count; i += 1) {
    const target = bug(world, `k${killer.id}${world.now}${i}`, 3, 1);
    world.damage(target, 999, killer.id, true, true);
    world.step(STEP_MS);
  }
}

describe('item stats', () => {
  it('no items change nothing', () => {
    expect(itemStats(items, new Map())).toBe(NO_ITEMS);
  });

  it('every copy adds its effect again; shields multiply', () => {
    const stats = itemStats(items, new Map<ItemId, number>(ITEM_IDS.map((id) => [id, 2])));
    expect(stats.dmgMult).toBeCloseTo(1 + 2 * param('knife', 'dmgPct'));
    expect(stats.takenMult).toBeCloseTo((1 - param('shield', 'resistPct')) ** 2);
    expect(stats.maxHpMult).toBeCloseTo(1 + 2 * param('apple', 'maxHpPct'));
    expect(stats.speedMult).toBeCloseTo(1 + 2 * param('winged_boots', 'speedPct'));
    expect(stats.intervalMult).toBeCloseTo(1 / (1 + 2 * param('boxing_gloves', 'attackSpeedPct')));
    expect(stats.lifesteal).toBeCloseTo(2 * param('vampire_fangs', 'lifestealPct'));
    expect(stats.targetMaxHpPct).toBeCloseTo(2 * param('baseball_bat', 'targetMaxHpPct'));
    expect(stats.orbChance).toBeCloseTo(2 * param('clover', 'orbChance'));
    expect(stats.doubleDropChance).toBeCloseTo(2 * param('cardboard_box', 'doubleDropChance'));
    expect(stats.regen?.hp).toBe(2 * param('tent', 'healHp'));
    expect(stats.rocket?.dmg).toBe(2 * param('rocket', 'dmg'));
  });

  it('rolls every item, and kills to the next item stay in range and grow with the waves', () => {
    const rng = mulberry32(3);
    const seen = new Set<ItemId>();
    for (let i = 0; i < 500; i += 1) seen.add(rollItem(items, rng));
    expect([...seen].sort()).toEqual([...ITEM_IDS].sort());
    for (let i = 0; i < 100; i += 1) {
      const kills = rollKillsToItem(drops, 1, rng);
      expect(kills).toBeGreaterThanOrEqual(drops.killsMin);
      expect(kills).toBeLessThanOrEqual(drops.killsMax);
      const later = rollKillsToItem(drops, 3, rng);
      expect(later).toBeGreaterThanOrEqual(Math.round(drops.killsMin * (1 + 2 * drops.spawnScaling)));
      expect(later).toBeLessThanOrEqual(Math.round(drops.killsMax * (1 + 2 * drops.spawnScaling)));
    }
  });
});

describe('item drops', () => {
  it('each player gets their own item every killsMin..killsMax bugs, and it flies to them', () => {
    const { world, fx } = makeWorld();
    const a = player(world, 'a', -4);
    const b = player(world, 'b', -8);
    squash(world, a, drops.killsMin - 1);
    expect(world.drops).toHaveLength(0);
    squash(world, a, drops.killsMax - drops.killsMin + 1);
    run(world, 3000);
    const held = [...a.items.values()].reduce((sum, n) => sum + n, 0);
    expect(held).toBe(1);
    expect(b.items.size).toBe(0); // nobody else's kills, nobody else's item
    expect(world.drops).toHaveLength(0);
    expect(fx.some((e) => e.type === 'pickup' && e.playerId === 'a')).toBe(true);
    expect(world.me(a).items).toEqual([{ id: [...a.items.keys()][0], count: 1 }]);
    expect(world.me(b).items).toBeUndefined();
  });

  it('a drop is in the snapshot with its owner while it is on its way', () => {
    const { world } = makeWorld();
    world.hasNpcs = true;
    const a = player(world);
    squash(world, a, drops.killsMax);
    const [drop] = world.snapshot(0).drops ?? [];
    expect(drop?.ownerId).toBe('a');
    expect(ITEM_IDS).toContain(drop?.type);
  });

  it('a cardboard box can double the drop', () => {
    const { world } = makeWorld();
    const a = player(world);
    a.stats = { ...NO_ITEMS, doubleDropChance: 1 };
    squash(world, a, drops.killsMax);
    expect(world.drops.length + [...a.items.values()].reduce((sum, n) => sum + n, 0)).toBe(2);
  });

  it('clover: a squashed bug leaves an orb that heals whoever needs it', () => {
    const { world } = makeWorld();
    const a = player(world, 'a', 3);
    a.stats = { ...NO_ITEMS, orbChance: 1 };
    squash(world, a, 1);
    expect(world.drops.filter((d) => d.type === HEAL_ORB)).toHaveLength(1); // full HP: left on the ground
    a.hp = 10;
    world.step(STEP_MS);
    expect(a.hp).toBeCloseTo(10 + orbHeal(items, a.maxHp));
    expect(world.drops).toHaveLength(0);
  });

  it('an orb nobody takes disappears', () => {
    const { world } = makeWorld();
    const a = player(world, 'a', -10);
    a.stats = { ...NO_ITEMS, orbChance: 1 };
    squash(world, a, 1);
    run(world, drops.orbLifetimeMs + 100);
    expect(world.drops).toHaveLength(0);
  });
});

describe('item effects in the world', () => {
  it('knife and bat add to a hit, the shield takes from it, flat damage ignores them', () => {
    const { world } = makeWorld();
    const a = player(world);
    const target = bug(world, 'bug', 0, 1000);
    world.giveItem(a, 'knife');
    world.giveItem(a, 'baseball_bat');
    const hit = 10 * (1 + param('knife', 'dmgPct')) + 1000 * param('baseball_bat', 'targetMaxHpPct');
    expect(world.damage(target, 10, 'a')).toBeCloseTo(hit);
    expect(world.damage(target, 10, 'a', false)).toBeCloseTo(10 * (1 + param('knife', 'dmgPct'))); // poison tick: no bat
    expect(world.damage(target, 10, 'a', true, true)).toBeCloseTo(10);
    world.giveItem(a, 'shield');
    expect(world.damage(a, 10, 'bug')).toBeCloseTo(10 * (1 - param('shield', 'resistPct')));
  });

  it('apple raises max HP and fills the new part; items survive a KO', () => {
    const { world } = makeWorld();
    const a = player(world);
    const base = a.maxHp;
    a.hp = 50;
    world.giveItem(a, 'apple');
    expect(a.maxHp).toBe(Math.round(base * (1 + param('apple', 'maxHpPct'))));
    expect(a.hp).toBe(50 + a.maxHp - base);
    bug(world, 'bug', 0);
    world.damage(a, 9999, 'bug');
    run(world, data.event.timings.respawnMs + 200);
    expect(a.alive).toBe(true);
    expect(a.hp).toBe(a.maxHp);
    expect(a.items.get('apple')).toBe(1);
  });

  it('vampire fangs heal a share of the damage dealt', () => {
    const { world } = makeWorld();
    const a = player(world);
    const target = bug(world, 'bug', 0, 1000);
    world.giveItem(a, 'vampire_fangs');
    a.hp = 50;
    world.damage(target, 100, 'a');
    expect(a.hp).toBeCloseTo(50 + 100 * param('vampire_fangs', 'lifestealPct'));
  });

  it('winged boots walk faster and boxing gloves shoot sooner', () => {
    const walked = (boots: boolean): number => {
      const { world } = makeWorld();
      const a = player(world);
      if (boots) world.giveItem(a, 'winged_boots');
      world.setInput('a', 1, 0);
      run(world, 500);
      return a.x + 4;
    };
    expect(walked(true)).toBeCloseTo(walked(false) * (1 + param('winged_boots', 'speedPct')));

    const { world } = makeWorld();
    const a = player(world);
    world.giveItem(a, 'boxing_gloves');
    world.load('a', GLYPH, 'shr', 90, false);
    tap(world, 'a');
    const wait = data.attacks.shr.intervalMs / (1 + param('boxing_gloves', 'attackSpeedPct'));
    expect(a.nextShotAt - world.now).toBeCloseTo(wait);
  });

  it('tent heals only after standing still long enough', () => {
    const { world } = makeWorld();
    const a = player(world);
    world.giveItem(a, 'tent');
    a.hp = 10;
    world.setInput('a', 1, 0);
    run(world, param('tent', 'stillMs') + 1000);
    expect(a.hp).toBe(10); // walking
    world.setInput('a', 0, 0);
    run(world, param('tent', 'stillMs') - STEP_MS);
    expect(a.hp).toBe(10); // not long enough yet
    run(world, param('tent', 'tickMs') * 2);
    expect(a.hp).toBeGreaterThanOrEqual(10 + param('tent', 'healHp'));
  });

  it('rocket fires on its own and hits every bug on its way', () => {
    const { world } = makeWorld();
    const a = player(world);
    const near = bug(world, 'near', -1, 100);
    const far = bug(world, 'far', 2, 100);
    world.giveItem(a, 'rocket');
    world.step(STEP_MS);
    expect(world.snapshot(0).projectiles[0]?.kind).toBe('rocket');
    run(world, 1000);
    expect(near.hp).toBe(100 - param('rocket', 'dmg'));
    expect(far.hp).toBe(100 - param('rocket', 'dmg'));
  });
});

describe('Bug Swarm scaling', () => {
  it('later bugs have more HP and bite harder, and no two walk alike', () => {
    const mode: Mode = {
      ...data.modes.bug_swarm,
      // Ticks only (no mosquitoes or titans yet), so every bug has the same base numbers.
      params: { ...data.modes.bug_swarm.params, waveIntervalMs: 60000, bugsFirstWave: 6, bugsPerWave: 6, maxBugs: 100, mosquitoFromMs: 1e9, titanFromMs: 1e9 },
    };
    const rules = createMode({ data, mode, rng: mulberry32(7) });
    const { world } = makeWorld();
    rules.start?.(world);
    for (let elapsed = 0; elapsed <= 60000; elapsed += STEP_MS) {
      rules.step?.(world);
      world.now += STEP_MS; // only the clock: nobody to walk at
    }
    const bugs = world.npcs();
    const first = bugs.slice(0, 6);
    const second = bugs.slice(6);
    const { tickHp: bugHp = 0, tickDmg: bugDmg = 0, tickSpeed: bugSpeed = 0, bugHpPerMin = 0, bugDmgPerMin = 0, bugSpeedVarMin = 0, bugSpeedVarMax = 0 } = mode.params;
    expect(second).toHaveLength(12);
    expect(first.every((b) => b.maxHp === bugHp)).toBe(true);
    expect(second.every((b) => b.maxHp === Math.round(bugHp * (1 + bugHpPerMin)))).toBe(true);
    expect(second[0]?.npc?.contactDmg).toBeCloseTo(bugDmg * (1 + bugDmgPerMin));
    expect(world.spawnScale).toBe(2);
    for (const b of bugs) {
      const off = Math.abs(b.character.speed / bugSpeed - 1);
      expect(off).toBeGreaterThanOrEqual(bugSpeedVarMin - 1e-9);
      expect(off).toBeLessThanOrEqual(bugSpeedVarMax + 1e-9);
    }
    expect(new Set(bugs.map((b) => b.character.speed)).size).toBeGreaterThan(1);
  });
});
