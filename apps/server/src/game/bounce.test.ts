import { describe, expect, it } from 'vitest';
import type { GameData } from '@sb/shared';
import { GLYPH, LANE_Z, aimed, data, geometryOf, makeWorld, place, run } from './testkit';

/** The real data with the snake's geometry changed. */
function withSnake(change: { lifeMs?: number; bounces?: number; bounceRangeM?: number }): GameData {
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

  it('jumps only `bounceRangeM` far, and a jump that misses ends close by instead of flying a full range', () => {
    const { world } = makeWorld(1, withSnake({ bounceRangeM: 6 }));
    place(world, 'py', 'py', -8);
    const first = place(world, 'first', 'kodee', -4);
    const far = place(world, 'far', 'kodee', 4); // 8 m past the first bite
    world.load('py', GLYPH, 'tilde', 80, false);
    aimed(world, 'py', 0);
    run(world, 2000);
    expect(first.poisons).toHaveLength(1);
    expect(far.poisons).toHaveLength(0);
    expect(world.projectiles).toHaveLength(0);

    // A jump whose target walks away: the snake gives up within its reach of the bite.
    const second = makeWorld(1, withSnake({ bounceRangeM: 6 })).world;
    place(second, 'py', 'py', -8);
    place(second, 'a', 'kodee', -4);
    const runner = place(second, 'b', 'kodee', 0);
    second.load('py', GLYPH, 'tilde', 80, false);
    aimed(second, 'py', 0);
    let jumped = false;
    for (let t = 0; t < 2000; t += 50) {
      second.step(50);
      const snake = second.projectiles[0];
      if (!jumped && snake && snake.bouncesLeft < (geometryOf('tilde', 'projectile').bounces ?? 0)) {
        jumped = true;
        runner.x = 30; // teleports out of the arena: nothing left to chase
        runner.z = 30;
      }
      if (snake) expect(snake.travelled).toBeLessThanOrEqual(jumped ? 6 + 1e-6 : snake.range);
    }
    expect(jumped).toBe(true);
    expect(second.projectiles).toHaveLength(0);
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
