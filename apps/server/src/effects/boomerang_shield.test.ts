import { describe, expect, it } from 'vitest';
import { GLYPH, data, makeWorld, place, run, tap } from '../game/testkit';

describe('effect: boomerang_shield (Kodee ?.)', () => {
  const { shieldMs } = data.attacks.safe_call.effect.params;

  it('is a boomerang, and a hit gives Kodee a shield that absorbs the next hit', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'kodee', 'kodee', -4);
    const target = place(world, 'target', 'leo', 0);
    world.load('kodee', GLYPH, 'safe_call', 80, false);
    const dmg = kodee.loaded[0]?.shots[0]?.dmg ?? 0;
    tap(world, 'kodee');
    run(world, 400);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg);
    expect(kodee.guardUntil).toBeGreaterThan(world.now);
    expect(world.snapshot(0).players.find((p) => p.id === 'kodee')?.state).toBe('shielded');

    expect(world.damage(kodee, 10, 'target')).toBe(0); // absorbed
    expect(kodee.hp).toBe(kodee.maxHp);
    expect(world.damage(kodee, 10, 'target')).toBe(10); // only one hit
    expect(world.snapshot(0).players.find((p) => p.id === 'kodee')?.state).toBe('alive');

    run(world, 3000);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg * 2); // the return pass hits too
  });

  it('wears off after shieldMs, and poison ticks do not use it up', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'kodee', 'kodee', 0);
    world.guard(kodee, shieldMs!);
    world.poison(kodee, 2, 2000, 'x');
    run(world, 2100);
    expect(kodee.hp).toBe(kodee.maxHp - 4);
    expect(kodee.guardUntil).toBeGreaterThan(world.now);
    run(world, shieldMs!);
    expect(world.damage(kodee, 10, 'x')).toBe(10);
  });
});
