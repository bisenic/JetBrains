import type { CharacterId, FxType, TrapType } from '@sb/shared';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from './math';
import { GLYPH, STEP_MS, data, makeWorld } from './testkit';
import type { World } from './world';

const CHARACTERS = Object.keys(data.characters) as CharacterId[];

/**
 * A full round with every character: bots move, draw their base shape or their boost shape (loaded directly,
 * since pickups do not exist yet) and fire with taps, aimed releases and holds.
 */
function brawl(world: World, seed: number, teams: boolean, bugs = 0) {
  const rng = mulberry32(seed);
  const ids = CHARACTERS.map((character, i) => {
    const id = `p${i}`;
    world.addFighter({ id, name: id, color: '#ffffff', character: data.characters[character], team: teams ? i % 2 : null });
    return id;
  });
  for (let i = 0; i < bugs; i += 1) {
    world.addFighter({
      id: `bug${i}`,
      name: 'Bug',
      color: '#00ff00',
      character: { ...data.characters.kodee, maxLoaded: 0 },
      team: 2,
      npc: { contactDmg: 5, hitMs: 1000 },
    });
  }
  const fx = new Set<FxType>();
  const traps = new Set<TrapType>();
  const fired = new Set<string>();
  const roundMs = data.event.roundSeconds * 1000;
  for (let t = 0; t < roundMs; t += STEP_MS) {
    const before = new Map(ids.map((id) => [id, world.fighter(id)?.loaded[0]] as const));
    const counts = new Map(ids.map((id) => [id, before.get(id)?.shots.length ?? 0] as const));
    for (const id of ids) {
      const fighter = world.fighter(id);
      if (!fighter) continue;
      if (rng() < 0.05) world.setInput(id, rng() * 2 - 1, rng() * 2 - 1);
      if (rng() < 0.08) {
        const shape = rng() < 0.5 ? fighter.character.base : fighter.character.boost;
        world.load(id, GLYPH, shape, 40 + rng() * 60, rng() < 0.05);
      }
      const roll = rng();
      if (roll < 0.04) {
        world.fireDown(id);
        world.fireUp(id);
      } else if (roll < 0.07) {
        const angle = rng() * Math.PI * 2 - Math.PI;
        world.fireDown(id);
        world.aim(id, angle);
        world.fireUp(id, angle);
      } else if (roll < 0.08) {
        world.fireDown(id); // a hold, released a bit later
      } else if (roll < 0.1 && fighter.fire.down) {
        world.fireUp(id);
      }
    }
    world.step(STEP_MS);
    for (const [id, entry] of before) {
      // The front entry lost a shot (or is gone): it fired (or was stolen, rarely).
      if (entry && (world.fighter(id)?.loaded[0] !== entry || entry.shots.length < (counts.get(id) ?? 0))) fired.add(entry.shape);
    }
    const snapshot = JSON.parse(JSON.stringify(world.snapshot(roundMs - t))) as ReturnType<World['snapshot']>;
    for (const trap of snapshot.traps) traps.add(trap.type);
    for (const fighter of world.fighters.values()) {
      expect(Number.isFinite(fighter.x) && Number.isFinite(fighter.z) && Number.isFinite(fighter.hp)).toBe(true);
      expect(fighter.hp).toBeGreaterThanOrEqual(0);
      expect(fighter.hp).toBeLessThanOrEqual(fighter.maxHp);
      expect(Math.abs(fighter.x)).toBeLessThanOrEqual(data.event.arena.halfWidthM + 1e-6);
      expect(Math.abs(fighter.z)).toBeLessThanOrEqual(data.event.arena.halfDepthM + 1e-6);
      if (!fighter.npc) JSON.stringify(world.me(fighter));
    }
  }
  return { fx, traps, fired };
}

describe('all eight characters brawl', () => {
  it('a free-for-all round with base and boost shapes runs without errors', () => {
    const { world, fx: events } = makeWorld(7);
    const { traps, fired } = brawl(world, 7, false);
    const types = new Set(events.map((f) => f.type));
    for (const type of ['hit', 'ko', 'heal', 'stun', 'reflect'] as const) expect(types).toContain(type);
    expect(traps).toEqual(new Set(['wall', 'snake_trap']));
    for (const attack of Object.values(data.attacks)) expect(fired).toContain(attack.shape);
    expect(world.ranking(1, 0).reduce((sum, row) => sum + row.kos, 0)).toBeGreaterThan(0);
  });

  it('a team round with bugs runs without errors', () => {
    const { world, fx: events } = makeWorld(11);
    brawl(world, 11, true, 4);
    expect(events.some((f) => f.type === 'heal')).toBe(true);
  });
});
