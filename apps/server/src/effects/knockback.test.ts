import { describe, expect, it } from 'vitest';
import { GLYPH, data, makeWorld, place, run, tap } from '../game/testkit';

describe('effect: knockback (Leo shifts)', () => {
  it('shoves the target along the shot and the shot stops there', () => {
    const { world, fx } = makeWorld();
    place(world, 'leo', 'leo', -4);
    const target = place(world, 'target', 'idea', -1);
    world.load('leo', GLYPH, 'shr', 80, false);
    tap(world, 'leo');
    run(world, 500);
    expect(target.x).toBeCloseTo(-1 + data.attacks.shr.effect.params.distanceM!);
    expect(target.hp).toBeLessThan(target.maxHp);
    expect(world.projectiles).toHaveLength(0);
    expect(target.stunUntil).toBe(0);
    expect(fx.some((f) => f.type === 'stun')).toBe(false);
  });

  it('>>> stuns when the target is pushed into the arena wall', () => {
    const { world, fx } = makeWorld();
    place(world, 'leo', 'leo', 11);
    const target = place(world, 'target', 'idea', 14); // the arena edge is 0.5 m behind it
    world.load('leo', GLYPH, 'ushr', 80, false);
    tap(world, 'leo');
    run(world, 300);
    expect(target.stunUntil).toBeGreaterThan(world.now);
    expect(fx.some((f) => f.type === 'stun' && f.playerId === 'target')).toBe(true);

    // Stunned fighters cannot move.
    const before = target.x;
    world.setInput('target', -1, 0);
    run(world, 100);
    expect(target.x).toBe(before);
  });

  it('>> into a wall does not stun (wallStunMs is 0)', () => {
    const { world } = makeWorld();
    place(world, 'leo', 'leo', 5);
    const target = place(world, 'target', 'idea', 8);
    world.load('leo', GLYPH, 'shr', 80, false);
    tap(world, 'leo');
    run(world, 300);
    expect(target.hp).toBeLessThan(target.maxHp);
    expect(target.stunUntil).toBe(0);
  });
});
