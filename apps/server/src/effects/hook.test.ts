import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, makeWorld, place, run, tap } from '../game/testkit';

describe('effect: hook (Gopher <-)', () => {
  it('pulls the hit enemy right next to Gopher', () => {
    const { world } = makeWorld();
    place(world, 'gopher', 'gopher', -6);
    const target = place(world, 'target', 'kodee', 2);
    world.load('gopher', GLYPH, 'chan', 80, false);
    const dmg = world.fighter('gopher')?.loaded[0]?.shots[0]?.dmg ?? 0;
    tap(world, 'gopher');
    run(world, 600);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg);
    expect(target.x).toBeCloseTo(-6 + data.attacks.chan.effect.params.stopDistanceM!);
    expect(target.z).toBeCloseTo(LANE_Z);
    expect(world.projectiles).toHaveLength(0);
  });

  it('does not push an enemy that is already close', () => {
    const { world } = makeWorld();
    place(world, 'gopher', 'gopher', -6);
    const target = place(world, 'target', 'kodee', -5);
    world.load('gopher', GLYPH, 'chan', 80, false);
    tap(world, 'gopher');
    run(world, 200);
    expect(target.hp).toBeLessThan(target.maxHp);
    expect(target.x).toBe(-5);
  });
});
