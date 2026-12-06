import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, geometryOf, makeWorld, place, run, tap } from '../game/testkit';

describe('effect: whirlwind (Air @ and ∞)', () => {
  const whirl = geometryOf('whirl', 'spin');
  const loop = geometryOf('loop', 'spin');
  const R = data.event.arena.playerRadiusM;

  it('@ hits everyone around Air on every tick and shoves them out', () => {
    const { world } = makeWorld();
    const air = place(world, 'air', 'air', 0);
    const near = place(world, 'near', 'kodee', 1.2);
    const behind = place(world, 'behind', 'idea', -1);
    const out = place(world, 'out', 'leo', 0, LANE_Z + whirl.radiusM + R + 0.3);
    world.load('air', GLYPH, 'whirl', 80, false);
    const dmg = air.loaded[0]?.shots[0]?.dmg ?? 0;
    tap(world, 'air');
    expect(near.hp).toBeCloseTo(near.maxHp - dmg); // the first tick is instant
    expect(near.x).toBeGreaterThan(1.2);
    run(world, whirl.ticks * whirl.tickMs);
    for (const hit of [near, behind]) expect(hit.hp).toBeCloseTo(hit.maxHp - dmg * whirl.ticks);
    expect(behind.x).toBeLessThan(-1);
    expect(out.hp).toBe(out.maxHp);
    expect(world.zones).toHaveLength(0);
  });

  it('the tornado moves with Air', () => {
    const { world } = makeWorld();
    const air = place(world, 'air', 'air', 0);
    const later = place(world, 'later', 'kodee', 0 + whirl.radiusM + 2);
    world.load('air', GLYPH, 'whirl', 80, false);
    tap(world, 'air');
    expect(later.hp).toBe(later.maxHp);
    air.x = later.x - 1;
    run(world, whirl.tickMs);
    expect(later.hp).toBeLessThan(later.maxHp);
    const [zone] = world.snapshot(0).projectiles;
    expect(zone).toMatchObject({ shape: 'whirl', z: LANE_Z, ownerId: 'air' });
    expect(zone?.x).toBeCloseTo(air.x, 2);
  });

  it('Air cannot fire again while spinning', () => {
    const { world } = makeWorld();
    const air = place(world, 'air', 'air', 0);
    world.load('air', GLYPH, 'whirl', 80, false);
    world.load('air', GLYPH, 'whirl', 80, false);
    expect(air.loaded[0]?.shots).toHaveLength(2);
    tap(world, 'air');
    run(world, whirl.tickMs);
    tap(world, 'air');
    expect(world.zones).toHaveLength(1);
    expect(air.loaded[0]?.shots).toHaveLength(1);
    // The next one is free once the tornado is over and the stack's interval has passed, whichever is later.
    run(world, Math.max(data.attacks.whirl.intervalMs, whirl.ticks * whirl.tickMs));
    tap(world, 'air');
    expect(world.zones).toHaveLength(1);
    expect(air.loaded).toHaveLength(0);
  });

  it('holding FIRE spins out every loaded charge, one after another', () => {
    const { world } = makeWorld();
    const air = place(world, 'air', 'air', 0);
    const near = place(world, 'near', 'kodee', 1.5);
    for (let i = 0; i < 3; i += 1) world.load('air', GLYPH, 'whirl', 80, false);
    const shots = (): number => air.loaded.reduce((n, e) => n + e.shots.length, 0);
    const total = shots();
    world.fireDown('air');
    run(world, data.event.fire.holdMs + 50);
    expect(world.zones).toHaveLength(1);
    run(world, (total - 1) * whirl.ticks * whirl.tickMs);
    expect(shots()).toBe(0);
    expect(world.zones).toHaveLength(1);
    expect(near.hp).toBeLessThan(near.maxHp);
    world.fireUp('air');
    run(world, whirl.ticks * whirl.tickMs + 50);
    expect(world.zones).toHaveLength(0);
  });

  it('∞ pulls enemies in, never closer than touching Air', () => {
    const { world } = makeWorld();
    place(world, 'air', 'air', 0);
    const far = place(world, 'far', 'kodee', loop.radiusM);
    const close = place(world, 'close', 'leo', -2 * R - 0.05);
    world.load('air', GLYPH, 'loop', 80, false);
    tap(world, 'air');
    run(world, loop.ticks * loop.tickMs);
    expect(far.x).toBeLessThan(loop.radiusM);
    expect(far.x).toBeGreaterThanOrEqual(2 * R - 1e-9);
    expect(close.x).toBeLessThanOrEqual(-2 * R + 1e-9);
    expect(far.hp).toBeLessThan(far.maxHp);
  });
});
