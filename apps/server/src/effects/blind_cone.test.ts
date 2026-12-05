import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, aimed, data, geometryOf, makeWorld, place, run, tap } from '../game/testkit';

describe('effect: blind_cone (Idea !)', () => {
  const { blindMs } = data.attacks.bang.effect.params;

  it('hits and blinds every enemy in the cone, nobody outside it', () => {
    const { world } = makeWorld();
    const idea = place(world, 'idea', 'idea', -6);
    const inCone = place(world, 'inCone', 'kodee', -3);
    const alsoIn = place(world, 'alsoIn', 'py', -2, LANE_Z + 1);
    const wide = place(world, 'wide', 'leo', -3, LANE_Z + 3.5);
    const far = place(world, 'far', 'ferris', -6 + geometryOf('bang', 'cone').rangeM + 1.5);
    world.load('idea', GLYPH, 'bang', 80, false);
    const dmg = idea.loaded[0]?.shots[0]?.dmg ?? 0;
    aimed(world, 'idea', 0);
    expect(world.projectiles).toHaveLength(0);
    for (const hit of [inCone, alsoIn]) {
      expect(hit.hp).toBeCloseTo(hit.maxHp - dmg);
      expect(hit.blindedUntil).toBe(world.now + blindMs!);
      expect(world.me(hit).blindedUntil).toBe(world.now + blindMs!);
    }
    for (const missed of [wide, far]) {
      expect(missed.hp).toBe(missed.maxHp);
      expect(missed.blindedUntil).toBe(0);
      expect(world.me(missed).blindedUntil).toBeUndefined();
    }
  });

  it('a blinded fighter cannot fire until it wears off', () => {
    const { world } = makeWorld();
    place(world, 'idea', 'idea', -6);
    const kodee = place(world, 'kodee', 'kodee', -3, LANE_Z, Math.PI);
    world.load('idea', GLYPH, 'bang', 80, false);
    world.load('kodee', GLYPH, 'lambda', 80, false);
    tap(world, 'idea');
    tap(world, 'kodee');
    expect(world.projectiles).toHaveLength(0);
    expect(kodee.loaded).toHaveLength(1);
    run(world, blindMs!);
    expect(world.me(kodee).blindedUntil).toBeUndefined();
    tap(world, 'kodee');
    expect(world.projectiles).toHaveLength(1);
  });

  it('a spawn-shielded enemy is not blinded', () => {
    const { world } = makeWorld();
    place(world, 'idea', 'idea', -6);
    const fresh = place(world, 'fresh', 'kodee', -3);
    fresh.shieldUntil = world.now + 5000;
    world.load('idea', GLYPH, 'bang', 80, false);
    tap(world, 'idea');
    expect(fresh.blindedUntil).toBe(0);
  });
});
