import { describe, expect, it } from 'vitest';
import type { GameData } from '@sb/shared';
import { GLYPH, LANE_Z, aimed, data, geometryOf, makeWorld, place, run } from './testkit';

/** The real data with the snake's geometry changed. */
function withSnake(change: { lifeMs?: number; bounces?: number }): GameData {
  const tilde = data.attacks.tilde;
  return { ...data, attacks: { ...data.attacks, tilde: { ...tilde, geometry: { ...geometryOf('tilde', 'projectile'), ...change } } } };
}

describe('projectile geometry: bounces and lifeMs (Py snake)', () => {
  it('bounces from target to target and bites each one once', () => {
    const { world } = makeWorld();
    place(world, 'py', 'py', -8);
    const targets = [-4, 0, 4].map((x, i) => place(world, `t${i}`, 'kodee', x));
    world.load('py', GLYPH, 'tilde', 80, false);
    const dmg = world.fighter('py')?.loaded[0]?.shots[0]?.dmg ?? 0;
    aimed(world, 'py', 0);
    run(world, 2000);
    for (const target of targets) {
      expect(target.poisons).toHaveLength(1); // bitten exactly once
      expect(target.hp).toBeLessThanOrEqual(target.maxHp - dmg);
      expect(target.hp).toBeGreaterThan(target.maxHp - 2 * dmg);
    }
    expect(world.projectiles).toHaveLength(0); // nobody left to jump to
  });

  it('turns back to a target behind it when it bounces', () => {
    const { world } = makeWorld();
    place(world, 'py', 'py', -8);
    const front = place(world, 'front', 'kodee', -3);
    const behind = place(world, 'behind', 'leo', -6, LANE_Z + 3); // passed before the first bite
    world.load('py', GLYPH, 'tilde', 80, false);
    aimed(world, 'py', 0);
    run(world, 2000);
    expect(front.poisons).toHaveLength(1);
    expect(behind.poisons).toHaveLength(1);
  });

  it('stops after `bounces` jumps', () => {
    const { world } = makeWorld(1, withSnake({ bounces: 1 }));
    place(world, 'py', 'py', -8);
    const targets = [-4, 0, 4].map((x, i) => place(world, `t${i}`, 'kodee', x));
    world.load('py', GLYPH, 'tilde', 80, false);
    aimed(world, 'py', 0);
    run(world, 2000);
    expect(targets.map((target) => target.poisons.length)).toEqual([1, 1, 0]);
    expect(world.projectiles).toHaveLength(0);
  });

  it('is gone when its lifetime is over, however far it got', () => {
    const { world } = makeWorld(1, withSnake({ lifeMs: 400 }));
    place(world, 'py', 'py', -8);
    place(world, 'far', 'kodee', 12, 9); // an enemy must exist, out of reach
    world.load('py', GLYPH, 'tilde', 80, false);
    aimed(world, 'py', 0);
    run(world, 350);
    expect(world.projectiles).toHaveLength(1);
    run(world, 100);
    expect(world.projectiles).toHaveLength(0);
  });
});
