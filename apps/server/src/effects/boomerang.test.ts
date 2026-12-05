import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, geometryOf, makeWorld, place, run, tap } from '../game/testkit';

const { rangeM, speedMps, returnSpeedMps, turnMinSpeedPct } = geometryOf('lambda', 'projectile');

/** Run until the boomerang turns for home (it brakes toward max range, so this is not range / speed). */
function runUntilTurned(world: ReturnType<typeof makeWorld>['world']): void {
  for (let ms = 0; ms < 5000 && world.projectiles[0] && !world.projectiles[0].returning; ms += 50) run(world, 50);
}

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

  it('flies out fast, brakes before it turns, then speeds up on the way home', () => {
    const { world } = makeWorld();
    place(world, 'kodee', 'kodee', -12);
    world.load('kodee', GLYPH, 'lambda', 80, false);
    tap(world, 'kodee');
    run(world, 50);
    const p = world.projectiles[0]!;
    const early = p.speed;
    expect(early).toBeGreaterThan(speedMps * 0.9);
    while (!p.returning && p.travelled < rangeM * 0.9) run(world, 50);
    expect(p.speed).toBeLessThan(early * 0.5); // braking near max range
    runUntilTurned(world);
    run(world, 50);
    const slowBack = p.speed;
    expect(slowBack).toBeLessThan(returnSpeedMps! * 0.6);
    expect(slowBack).toBeGreaterThanOrEqual(returnSpeedMps! * turnMinSpeedPct!);
    run(world, 400);
    expect(p.speed).toBeGreaterThan(slowBack); // accelerating home
  });

  it('disappears if its owner is gone', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'kodee', 'kodee', -4);
    world.load('kodee', GLYPH, 'lambda', 80, false);
    tap(world, 'kodee');
    runUntilTurned(world);
    expect(world.projectiles[0]?.returning).toBe(true);
    kodee.alive = false;
    kodee.respawnAt = Infinity;
    run(world, 100);
    expect(world.projectiles).toHaveLength(0);
  });
});
