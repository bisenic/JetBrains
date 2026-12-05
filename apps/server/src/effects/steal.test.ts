import { describe, expect, it } from 'vitest';
import { GLYPH, data as realData, makeWorld as makeRealWorld, place, run, tap } from '../game/testkit';

// `&` is now a bomb in data/attacks.json; the steal effect is tested on an `&` that still borrows.
const data = {
  ...realData,
  attacks: { ...realData.attacks, amp: { ...realData.attacks.amp, effect: { id: 'steal', params: { slowPct: 0.3, slowMs: 1500 } } } },
};
const makeWorld = () => makeRealWorld(1, data);

describe('effect: steal (Ferris borrow)', () => {
  it('takes one loaded charge from the target into Ferris\'s queue', () => {
    const { world } = makeWorld();
    const ferris = place(world, 'ferris', 'ferris', -4);
    const target = place(world, 'target', 'kodee', 0, undefined, Math.PI);
    world.load('target', GLYPH, 'lambda', 80, false);
    world.load('target', GLYPH, 'lambda', 80, false);
    world.load('ferris', GLYPH, 'amp', 80, false);

    tap(world, 'ferris');
    run(world, 500);
    expect(target.loaded[0]?.shots).toHaveLength(1);
    expect(ferris.loaded).toHaveLength(1);
    expect(ferris.loaded[0]).toMatchObject({ shape: 'lambda', maxCharges: 1 });
    expect(target.slowUntil).toBe(0);

    // The borrowed boomerang works for Ferris and comes back to Ferris.
    tap(world, 'ferris');
    run(world, 200);
    expect(world.projectiles[0]).toMatchObject({ shape: 'lambda', ownerId: 'ferris' });
  });

  it('slows the target when there is nothing to steal', () => {
    const { world } = makeWorld();
    place(world, 'ferris', 'ferris', -4);
    const target = place(world, 'target', 'kodee', 0);
    world.load('ferris', GLYPH, 'amp', 80, false);
    tap(world, 'ferris');
    run(world, 500);
    const { slowPct, slowMs } = data.attacks.amp.effect.params;
    expect(target.slowPct).toBe(slowPct);
    expect(target.slowUntil).toBeGreaterThan(world.now);

    const start = target.x;
    world.setInput('target', 1, 0);
    run(world, 500);
    const full = data.event.arena.moveSpeedMps * target.character.speed * 0.5;
    expect(target.x - start).toBeCloseTo(full * (1 - slowPct!));

    world.setInput('target', 0, 0);
    run(world, slowMs!);
    world.setInput('target', -1, 0);
    const later = target.x;
    run(world, 500);
    expect(later - target.x).toBeCloseTo(full); // back to normal speed
  });
});
