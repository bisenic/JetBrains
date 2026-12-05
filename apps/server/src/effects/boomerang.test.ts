import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, geometryOf, makeWorld, place, run, tap } from '../game/testkit';

const { rangeM, speedMps } = geometryOf('lambda', 'projectile');
/** Ms until the boomerang reaches max range and turns. */
const outMs = (rangeM / speedMps) * 1000;

describe('effect: boomerang (Kodee lambda)', () => {
  it('hits on the way out and on the way back, pulls on the return, and is caught', () => {
    const { world } = makeWorld();
    place(world, 'kodee', 'kodee', -4);
    const target = place(world, 'target', 'leo', 0);
    world.load('kodee', GLYPH, 'lambda', 80, false);
    const perPass = world.fighter('kodee')?.loaded[0]?.shots[0]?.dmg ?? 0;
    expect(perPass).toBeGreaterThan(data.attacks.lambda.dmg.min);

    tap(world, 'kodee');
    run(world, 400); // out: passes the target once
    expect(target.hp).toBeCloseTo(target.maxHp - perPass);
    expect(world.projectiles).toHaveLength(1); // it pierces

    run(world, 3000);
    expect(target.hp).toBeCloseTo(target.maxHp - perPass * 2);
    expect(target.x).toBeCloseTo(-data.attacks.lambda.effect.params.pullM!); // pulled toward Kodee
    expect(target.z).toBeCloseTo(LANE_Z);
    expect(world.projectiles).toHaveLength(0); // caught by its owner
  });

  it('turns back at an obstacle instead of disappearing', () => {
    const { world } = makeWorld();
    place(world, 'kodee', 'kodee', 2, -1.5); // facing the rock at (6, -1.5)
    world.load('kodee', GLYPH, 'lambda', 80, false);
    tap(world, 'kodee');
    run(world, 250); // 3.5 m to the rock: it has turned, and is not home yet
    expect(world.projectiles[0]?.returning).toBe(true);
    run(world, 1000);
    expect(world.projectiles).toHaveLength(0);
  });

  it('disappears if its owner is gone', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'kodee', 'kodee', -4);
    world.load('kodee', GLYPH, 'lambda', 80, false);
    tap(world, 'kodee');
    run(world, outMs + 100);
    expect(world.projectiles[0]?.returning).toBe(true);
    kodee.alive = false;
    kodee.respawnAt = Infinity;
    run(world, 100);
    expect(world.projectiles).toHaveLength(0);
  });
});
