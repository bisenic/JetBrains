import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, aimed, data, geometryOf, makeWorld, place, run } from '../game/testkit';

const { durationMs } = data.attacks.empty_set.effect.params;
const { rangeM: range, lengthM, thicknessM } = geometryOf('empty_set', 'wall');

function raise() {
  const made = makeWorld();
  const grip = place(made.world, 'grip', 'grip', -6);
  made.world.load('grip', GLYPH, 'empty_set', 80, false);
  aimed(made.world, 'grip', 0);
  return { ...made, grip };
}

describe('effect: wall (Linter ∅)', () => {
  it('rises in front of Linter, across the aim, and shows in snapshot.traps', () => {
    const { world, grip } = raise();
    expect(world.projectiles).toHaveLength(0);
    expect(world.snapshot(0).traps).toEqual([{ id: 't1', type: 'wall', x: -6 + range, z: LANE_Z, ownerId: 'grip' }]);
    const wall = world.traps[0]?.wall;
    expect(Math.hypot((wall?.ax ?? 0) - (wall?.bx ?? 0), (wall?.az ?? 0) - (wall?.bz ?? 0))).toBeCloseTo(lengthM);
    expect(wall?.ax).toBeCloseTo(grip.x + range); // perpendicular to the +x aim
    expect(wall?.halfThickness).toBeCloseTo(thicknessM / 2);
  });

  it('blocks enemy and own projectiles until it expires', () => {
    const { world, grip } = raise();
    const leo = place(world, 'leo', 'leo', 0, LANE_Z, Math.PI);
    world.load('leo', GLYPH, 'shr', 80, false);
    world.load('grip', GLYPH, 'sigma', 80, false);
    aimed(world, 'leo', Math.PI);
    run(world, 1000);
    expect(grip.hp).toBe(grip.maxHp);
    aimed(world, 'grip', 0);
    run(world, 1000);
    expect(leo.hp).toBe(leo.maxHp);
    expect(world.projectiles).toHaveLength(0);

    run(world, durationMs!);
    expect(world.traps).toHaveLength(0);
    expect(world.snapshot(0).traps).toEqual([]);
    world.load('leo', GLYPH, 'shr', 80, false);
    aimed(world, 'leo', Math.PI);
    run(world, 1000);
    expect(grip.hp).toBeLessThan(grip.maxHp);
  });

  it('hurts and shoves out an enemy standing where it rises', () => {
    const { world } = makeWorld();
    place(world, 'grip', 'grip', -6);
    const target = place(world, 'target', 'kodee', -6 + range, LANE_Z + 0.5);
    world.load('grip', GLYPH, 'empty_set', 80, false);
    aimed(world, 'grip', 0);
    expect(target.hp).toBeCloseTo(target.maxHp - data.attacks.empty_set.dmg.min);
    expect(target.x).toBeCloseTo(-6 + range + thicknessM / 2 + data.event.arena.playerRadiusM);
  });

  it('nobody walks through it', () => {
    const { world } = raise();
    const walker = place(world, 'walker', 'kodee', -3);
    world.setInput('walker', -1, 0);
    run(world, 2000);
    expect(walker.x).toBeCloseTo(-6 + range + thicknessM / 2 + data.event.arena.playerRadiusM);
  });

  it('Leo >>> into the wall stuns (it counts as a wall for the knockback)', () => {
    const { world, fx } = raise();
    const target = place(world, 'target', 'idea', -3.5);
    place(world, 'leo', 'leo', -1, LANE_Z, Math.PI);
    world.load('leo', GLYPH, 'ushr', 80, false);
    world.fireDown('leo');
    world.aim('leo', Math.PI);
    world.fireUp('leo', Math.PI);
    run(world, 300);
    expect(target.stunUntil).toBeGreaterThan(world.now);
    expect(fx.some((f) => f.type === 'stun' && f.playerId === 'target')).toBe(true);
  });
});
