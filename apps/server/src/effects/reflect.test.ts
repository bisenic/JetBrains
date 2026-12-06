import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, aimed, data, makeWorld, place, run, tap } from '../game/testkit';

describe('effect: reflect (Ferris ?)', () => {
  const { durationMs } = data.attacks.try.effect.params;

  it('sends the next projectile back at its owner at full damage, once', () => {
    const { world, fx } = makeWorld();
    const ferris = place(world, 'ferris', 'ferris', 0, LANE_Z, Math.PI);
    const leo = place(world, 'leo', 'leo', -5);
    world.load('ferris', GLYPH, 'try', 80, false);
    tap(world, 'ferris');
    expect(world.projectiles).toHaveLength(0);
    expect(ferris.reflectUntil).toBe(world.now + durationMs!);

    world.load('leo', GLYPH, 'shr', 80, false);
    const dmg = leo.loaded[0]?.shots[0]?.dmg ?? 0;
    world.fireDown('leo');
    world.fireUp('leo'); // one shot, auto-aimed at Ferris
    run(world, 1000);
    expect(ferris.hp).toBe(ferris.maxHp);
    expect(leo.hp).toBeCloseTo(leo.maxHp - dmg);
    expect(fx.filter((f) => f.type === 'reflect')).toEqual([{ type: 'reflect', x: 0, z: LANE_Z, playerId: 'ferris' }]);
    expect(leo.x).toBeLessThan(-5); // the knockback came along

    tap(world, 'leo'); // the second shot of the clip
    run(world, 1000);
    expect(ferris.hp).toBeCloseTo(ferris.maxHp - dmg);
  });

  it('wears off after durationMs', () => {
    const { world } = makeWorld();
    const ferris = place(world, 'ferris', 'ferris', 0);
    place(world, 'leo', 'leo', -5);
    world.load('ferris', GLYPH, 'try', 80, false);
    tap(world, 'ferris');
    run(world, durationMs!);
    world.load('leo', GLYPH, 'shr', 80, false);
    aimed(world, 'leo', 0);
    run(world, 1500);
    expect(ferris.hp).toBeLessThan(ferris.maxHp);
  });
});
