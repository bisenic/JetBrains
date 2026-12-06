import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, aimed, makeWorld, place, run, seekerData } from '../game/testkit';

// No attack in data/attacks.json homes at the moment: these run on the test kit's seeker shot.
const data = seekerData({ bounces: 0 });

describe('homing geometry', () => {
  it('every shot of the clip curves to an enemy off the firing line and hits', () => {
    const { world } = makeWorld(1, data);
    const shooter = place(world, 'shooter', 'leo', -6);
    const target = place(world, 'target', 'kodee', 0, LANE_Z + 2.5);
    world.load('shooter', GLYPH, 'shr', 80, false);
    aimed(world, 'shooter', 0); // the whole clip, locked straight along +x
    run(world, 3000);
    expect(shooter.loaded).toHaveLength(0);
    expect(target.hp).toBeLessThan(target.maxHp);
    expect(world.projectiles).toHaveLength(0);
  });

  it('flies straight when nobody is in seek range', () => {
    const { world } = makeWorld(1, data);
    place(world, 'shooter', 'leo', -6);
    place(world, 'far', 'kodee', -6, 6);
    world.load('shooter', GLYPH, 'shr', 80, false);
    aimed(world, 'shooter', 0);
    run(world, 200);
    expect(world.projectiles[0]?.angle).toBe(0);
    expect(world.projectiles[0]?.z).toBeCloseTo(LANE_Z);
  });
});
