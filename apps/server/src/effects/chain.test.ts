import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, makeWorld, place, run, tap } from '../game/testkit';

describe('effect: chain (Storm {} and $)', () => {
  it('a bolt hit jumps to one more enemy nearby for part of the damage', () => {
    const { world } = makeWorld();
    const storm = place(world, 'storm', 'storm', -6);
    const target = place(world, 'target', 'kodee', 0);
    const near = place(world, 'near', 'leo', 0, LANE_Z + 1.6);
    const nearer = place(world, 'nearer', 'py', 0, LANE_Z - 1.3);
    const far = place(world, 'far', 'ferris', 0, LANE_Z + 5);
    world.load('storm', GLYPH, 'braces', 80, false);
    const dmg = storm.loaded[0]?.shots[0]?.dmg ?? 0;
    tap(world, 'storm'); // one bolt
    run(world, 600);
    const { dmgFactor } = data.attacks.braces.effect.params;
    expect(target.hp).toBeCloseTo(target.maxHp - dmg);
    expect(nearer.hp).toBeCloseTo(nearer.maxHp - dmg * dmgFactor!); // the closest one only
    expect(near.hp).toBe(near.maxHp);
    expect(far.hp).toBe(far.maxHp);
  });

  it('does not chain when nobody else is in range, and never to a teammate', () => {
    const { world } = makeWorld();
    const storm = place(world, 'storm', 'storm', -6);
    const target = place(world, 'target', 'kodee', 0);
    const mate = place(world, 'mate', 'leo', 0, LANE_Z + 1.5);
    storm.team = 0;
    mate.team = 0;
    target.team = 1;
    world.load('storm', GLYPH, 'braces', 80, false);
    tap(world, 'storm');
    run(world, 600);
    expect(target.hp).toBeLessThan(target.maxHp);
    expect(mate.hp).toBe(mate.maxHp);
  });

  it('$ holds into a fast burst: the whole clip empties while FIRE is held', () => {
    const { world } = makeWorld();
    const storm = place(world, 'storm', 'storm', -6);
    const target = place(world, 'target', 'ferris', -1);
    world.load('storm', GLYPH, 'dollar', 80, false);
    const dmg = storm.loaded[0]?.shots[0]?.dmg ?? 0;
    world.fireDown('storm');
    run(world, data.event.fire.holdMs + data.attacks.dollar.intervalMs * data.attacks.dollar.charges + 500);
    world.fireUp('storm');
    expect(storm.loaded).toHaveLength(0);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg * data.attacks.dollar.charges);
  });
});
