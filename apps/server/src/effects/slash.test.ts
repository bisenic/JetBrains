import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, aimed, data, geometryOf, makeWorld, place, run } from '../game/testkit';

describe('effect: slash (Gopher <-)', () => {
  const { knockbackM } = data.attacks.chan.effect.params;
  const { rangeM } = geometryOf('chan', 'cone');

  it('hits and shoves every enemy in the short cone in front, nobody behind or out of reach', () => {
    const { world } = makeWorld();
    const gopher = place(world, 'gopher', 'gopher', -6);
    const front = place(world, 'front', 'kodee', -6 + rangeM - 0.5);
    const side = place(world, 'side', 'py', -5, LANE_Z + 1);
    const behind = place(world, 'behind', 'leo', -8);
    const far = place(world, 'far', 'ferris', -6 + rangeM + 1.5);
    world.load('gopher', GLYPH, 'chan', 80, false);
    const dmg = gopher.loaded[0]?.shots[0]?.dmg ?? 0;
    const frontX = front.x;
    aimed(world, 'gopher', 0);
    expect(world.projectiles).toHaveLength(0); // melee: nothing flies
    for (const hit of [front, side]) expect(hit.hp).toBeCloseTo(hit.maxHp - dmg);
    expect(front.x).toBeCloseTo(frontX + knockbackM!);
    for (const missed of [behind, far]) expect(missed.hp).toBe(missed.maxHp);
  });

  it('shows the swing on the big screen for a moment', () => {
    const { world } = makeWorld();
    place(world, 'gopher', 'gopher', -6);
    world.load('gopher', GLYPH, 'chan', 80, false);
    aimed(world, 'gopher', Math.PI / 2);
    const swing = world.snapshot(0).projectiles;
    expect(swing).toEqual([{ id: 'z1', glyphId: 'g1', shape: 'chan', x: -6, z: LANE_Z, rot: 1.57, ownerId: 'gopher' }]);
    run(world, 300);
    expect(world.snapshot(0).projectiles).toEqual([]);
  });
});
