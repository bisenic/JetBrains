import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, aimed, data, geometryOf, makeWorld, place, run } from '../game/testkit';

describe('effect: quake (Linter Σ ground slam)', () => {
  const { knockUpMs } = data.attacks.sigma.effect.params;
  const { rangeM } = geometryOf('sigma', 'cone');

  it('hits and knocks up every enemy on the broken ground, nobody behind or out of reach', () => {
    const { world, fx } = makeWorld();
    const grip = place(world, 'grip', 'grip', -6);
    const front = place(world, 'front', 'kodee', -6 + rangeM - 0.5);
    const near = place(world, 'near', 'idea', -4.5, LANE_Z + 0.4);
    const behind = place(world, 'behind', 'leo', -8);
    const far = place(world, 'far', 'ferris', -6 + rangeM + 1.5);
    world.load('grip', GLYPH, 'sigma', 80, false);
    const dmg = grip.loaded[0]?.shots[0]?.dmg ?? 0;
    const frontX = front.x;
    aimed(world, 'grip', 0);
    expect(world.projectiles).toHaveLength(0); // the ground breaks: nothing flies
    for (const hit of [front, near]) {
      expect(hit.hp).toBeCloseTo(hit.maxHp - dmg);
      expect(hit.stunUntil).toBe(world.now + knockUpMs!);
      expect(fx.some((f) => f.type === 'stun' && f.playerId === hit.id && f.value === knockUpMs)).toBe(true);
    }
    expect(front.x).toBe(frontX); // straight up, not pushed away
    for (const missed of [behind, far]) {
      expect(missed.hp).toBe(missed.maxHp);
      expect(missed.stunUntil).toBe(0);
    }
  });

  it('a knocked-up fighter cannot move until it lands', () => {
    const { world } = makeWorld();
    place(world, 'grip', 'grip', -6);
    const target = place(world, 'target', 'kodee', -4);
    world.load('grip', GLYPH, 'sigma', 80, false);
    aimed(world, 'grip', 0);
    world.setInput('target', 1, 0);
    run(world, knockUpMs! - 50);
    expect(target.x).toBe(-4);
    run(world, 200);
    expect(target.x).toBeGreaterThan(-4);
  });

  it('shows the broken ground on the big screen for a moment', () => {
    const { world } = makeWorld();
    place(world, 'grip', 'grip', -6);
    world.load('grip', GLYPH, 'sigma', 80, false);
    aimed(world, 'grip', 0);
    expect(world.snapshot(0).projectiles).toEqual([{ id: 'z1', glyphId: 'g1', shape: 'sigma', x: -6, z: LANE_Z, rot: 0, ownerId: 'grip' }]);
    run(world, 300);
    expect(world.snapshot(0).projectiles).toEqual([]);
  });

  it('waits its full interval between two slams', () => {
    const { world } = makeWorld();
    const grip = place(world, 'grip', 'grip', -6);
    const target = place(world, 'target', 'ferris', -4);
    world.load('grip', GLYPH, 'sigma', 80, false);
    world.load('grip', GLYPH, 'sigma', 80, false);
    const dmg = grip.loaded[0]?.shots[0]?.dmg ?? 0;
    aimed(world, 'grip', 0);
    run(world, data.attacks.sigma.intervalMs - 100);
    aimed(world, 'grip', 0); // too early: buffered or dropped, never fired now
    expect(target.hp).toBeCloseTo(target.maxHp - dmg);
  });
});
