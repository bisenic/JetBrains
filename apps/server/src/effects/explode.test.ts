import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, makeWorld, place, run, tap } from '../game/testkit';

const { blastM } = data.attacks.amp.effect.params;

describe('effect: explode (Ferris & bomb)', () => {
  it('a direct hit blows up and also damages enemies around the target, never the thrower', () => {
    const { world } = makeWorld();
    const ferris = place(world, 'ferris', 'ferris', -4);
    const target = place(world, 'target', 'kodee', 0);
    const near = place(world, 'near', 'leo', 0.5, LANE_Z + 1.5);
    const far = place(world, 'far', 'idea', 0, LANE_Z + blastM! + 3);
    world.load('ferris', GLYPH, 'amp', 80, false);
    const dmg = ferris.loaded[0]?.shots[0]?.dmg ?? 0;
    expect(dmg).toBeGreaterThanOrEqual(data.attacks.amp.dmg.min);
    tap(world, 'ferris');
    run(world, 1500);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg); // once, not twice
    expect(near.hp).toBeCloseTo(near.maxHp - dmg);
    expect(far.hp).toBe(far.maxHp);
    expect(ferris.hp).toBe(ferris.maxHp);
  });

  it('a miss explodes where it lands, at max range', () => {
    const { world } = makeWorld();
    const ferris = place(world, 'ferris', 'ferris', -8);
    const { rangeM } = data.attacks.amp.geometry as { rangeM: number };
    // 1.5 m past the landing spot: out of the shot's own reach (so the tap fires straight ahead and misses),
    // inside the blast.
    const bystander = place(world, 'bystander', 'leo', -8 + rangeM + 1.5);
    world.load('ferris', GLYPH, 'amp', 80, false);
    const dmg = ferris.loaded[0]?.shots[0]?.dmg ?? 0;
    tap(world, 'ferris');
    run(world, 600);
    expect(bystander.hp).toBe(bystander.maxHp); // still flying: the bomb is slow
    run(world, 2500);
    expect(world.projectiles).toHaveLength(0);
    expect(bystander.hp).toBeCloseTo(bystander.maxHp - dmg);
  });
});
