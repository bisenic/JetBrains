import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, geometryOf, makeWorld, place, run, tap } from '../game/testkit';

function blast(distance: number) {
  const { world } = makeWorld();
  const grip = place(world, 'grip', 'grip', -6);
  const target = place(world, 'target', 'ferris', -6 + distance);
  world.load('grip', GLYPH, 'sigma', 80, false);
  const dmg = grip.loaded[0]?.shots[0]?.dmg ?? 0;
  tap(world, 'grip');
  run(world, 1000);
  return { world, target, hits: Math.round((target.maxHp - target.hp) / dmg) };
}

describe('effect: shotgun (Grip Σ)', () => {
  const { knockbackM } = data.attacks.sigma.effect.params;
  const { pellets } = geometryOf('sigma', 'projectile');

  it('fires a fan of pellets', () => {
    const { world } = makeWorld();
    place(world, 'grip', 'grip', -6);
    world.load('grip', GLYPH, 'sigma', 80, false);
    tap(world, 'grip');
    expect(world.projectiles).toHaveLength(pellets!);
    expect(new Set(world.projectiles.map((p) => p.angle)).size).toBe(pellets);
  });

  it('point blank: every pellet hits; farther: fewer do', () => {
    const close = blast(1.5);
    const far = blast(4);
    expect(close.hits).toBe(pellets);
    expect(far.hits).toBeGreaterThan(0);
    expect(far.hits).toBeLessThan(close.hits);
  });

  it('shoves the target back once per volley, not once per pellet', () => {
    const { target } = blast(1.5);
    expect(Math.hypot(target.x - -4.5, target.z - LANE_Z)).toBeCloseTo(knockbackM!);
  });
});
