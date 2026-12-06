import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, aimed, seekerData, makeWorld, place, run } from '../game/testkit';

const data = seekerData();

describe('effect: poison (a flying snake)', () => {
  it('curves into a target a straight shot would miss, then poisons it', () => {
    const { world } = makeWorld(1, data);
    place(world, 'shooter', 'leo', -6);
    const target = place(world, 'target', 'kodee', 0, LANE_Z + 2); // 2 m off the firing line
    world.load('shooter', GLYPH, 'shr', 80, false);
    const dmg = world.fighter('shooter')?.loaded[0]?.shots[0]?.dmg ?? 0;

    aimed(world, 'shooter', 0); // straight along +x, no auto-aim
    run(world, 1200);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg);
    expect(target.poisons).toHaveLength(1);

    const { poisonDps, poisonMs } = data.attacks.shr.effect.params;
    run(world, poisonMs! + 1000);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg - poisonDps! * (poisonMs! / 1000));
    expect(target.poisons).toHaveLength(0);
  });

  it('flies straight when nobody is in seek range', () => {
    const { world } = makeWorld(1, data);
    place(world, 'shooter', 'leo', -6);
    place(world, 'far', 'kodee', -6, 8);
    world.load('shooter', GLYPH, 'shr', 80, false);
    aimed(world, 'shooter', 0);
    run(world, 500);
    expect(world.projectiles[0]?.angle).toBe(0);
    expect(world.projectiles[0]?.z).toBeCloseTo(LANE_Z);
  });

  it('credits the KO to the snake owner when poison finishes the target', () => {
    const { world } = makeWorld(1, data);
    const shooter = place(world, 'shooter', 'leo', -6);
    const target = place(world, 'target', 'kodee', -3);
    target.hp = 16;
    world.load('shooter', GLYPH, 'shr', 80, false);
    aimed(world, 'shooter', 0);
    run(world, 2500);
    expect(target.alive).toBe(false);
    expect(shooter.kos).toBe(1);
  });
});
