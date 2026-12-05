import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, aimed, data, makeWorld, place, run } from '../game/testkit';

describe('effect: mini_gopher (Gopher go)', () => {
  it('every gopher of the clip runs to an enemy off the firing line and bites', () => {
    const { world } = makeWorld();
    const gopher = place(world, 'gopher', 'gopher', -6);
    const target = place(world, 'target', 'kodee', 0, LANE_Z + 2.5);
    world.load('gopher', GLYPH, 'go', 80, false);
    const dmg = gopher.loaded[0]?.shots[0]?.dmg ?? 0;
    aimed(world, 'gopher', 0); // the whole clip, locked straight along +x
    run(world, 3000);
    expect(gopher.loaded).toHaveLength(0);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg * data.attacks.go.charges);
    expect(world.projectiles).toHaveLength(0);
  });

  it('runs straight when nobody is in seek range', () => {
    const { world } = makeWorld();
    place(world, 'gopher', 'gopher', -6);
    place(world, 'far', 'kodee', -6, 6);
    world.load('gopher', GLYPH, 'go', 80, false);
    aimed(world, 'gopher', 0);
    run(world, 200);
    expect(world.projectiles[0]?.angle).toBe(0);
    expect(world.projectiles[0]?.z).toBeCloseTo(LANE_Z);
  });
});
