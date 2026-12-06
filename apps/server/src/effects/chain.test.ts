import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, geometryOf, makeWorld, place, run, tap } from '../game/testkit';

describe('effect: chain (Storm {} and $)', () => {
  const { rangeM } = geometryOf('braces', 'cone');
  const { jumpM, dmgFactor } = data.attacks.braces.effect.params;

  it('strikes the nearest enemy at once and jumps to every enemy near it for part of the damage', () => {
    const { world, fx } = makeWorld();
    const storm = place(world, 'storm', 'storm', -6);
    const target = place(world, 'target', 'kodee', -1);
    const behind = place(world, 'behind', 'grip', 1); // in the cone too, but further away
    const near = place(world, 'near', 'leo', -1, LANE_Z + 1.6);
    const nearer = place(world, 'nearer', 'idea', -1, LANE_Z - 1.3);
    const far = place(world, 'far', 'ferris', -1, LANE_Z + jumpM! + 2);
    world.load('storm', GLYPH, 'braces', 80, false);
    const dmg = storm.loaded[0]?.shots[0]?.dmg ?? 0;
    tap(world, 'storm'); // one bolt, no flight time
    expect(target.hp).toBeCloseTo(target.maxHp - dmg);
    for (const jumped of [behind, near, nearer]) expect(jumped.hp).toBeCloseTo(jumped.maxHp - dmg * dmgFactor!);
    expect(far.hp).toBe(far.maxHp);
    // One arc from Storm to the target, then one from the target to each enemy it jumped to.
    const arcs = fx.filter((f) => f.type === 'chain');
    expect(arcs).toHaveLength(4);
    expect(arcs[0]).toMatchObject({ playerId: 'storm', x: target.x, z: target.z });
    expect(arcs.slice(1).every((arc) => arc.playerId === 'target')).toBe(true);
  });

  it('does not reach past its range, and never hits a teammate', () => {
    const { world, fx } = makeWorld();
    const storm = place(world, 'storm', 'storm', -6);
    const target = place(world, 'target', 'kodee', -6 + rangeM + 2);
    const mate = place(world, 'mate', 'leo', -4);
    const enemy = place(world, 'enemy', 'idea', -3);
    storm.team = 0;
    mate.team = 0;
    target.team = 1;
    enemy.team = 1;
    world.load('storm', GLYPH, 'braces', 80, false);
    tap(world, 'storm');
    expect(enemy.hp).toBeLessThan(enemy.maxHp);
    expect(mate.hp).toBe(mate.maxHp);
    expect(target.hp).toBe(target.maxHp);
    // Nobody to hit: the bolt still shows, straight ahead.
    enemy.x = 50;
    run(world, data.attacks.braces.intervalMs + 50);
    tap(world, 'storm');
    const last = fx.filter((f) => f.type === 'chain').at(-1);
    expect(last).toMatchObject({ playerId: 'storm', x: storm.x + rangeM });
    expect(target.hp).toBe(target.maxHp);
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
