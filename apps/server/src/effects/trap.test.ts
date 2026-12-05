import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, geometryOf, makeWorld, place, run, tap } from '../game/testkit';

describe('effect: trap (Py @)', () => {
  const { durationMs, rootMs } = data.attacks.at.effect.params;
  const range = geometryOf('at', 'spot').rangeM;

  it('lays a snake trap in front of Py that bites and roots the first enemy on it', () => {
    const { world, fx } = makeWorld();
    const py = place(world, 'py', 'py', -6);
    world.load('py', GLYPH, 'at', 80, false);
    const dmg = py.loaded[0]?.shots[0]?.dmg ?? 0;
    tap(world, 'py');
    expect(world.projectiles).toHaveLength(0);
    expect(world.snapshot(0).traps).toEqual([{ id: 't1', type: 'snake_trap', x: -6 + range, z: LANE_Z, ownerId: 'py' }]);

    py.moveX = 0; // Py itself never triggers it
    const first = place(world, 'first', 'kodee', -2);
    const second = place(world, 'second', 'leo', -1);
    world.setInput('first', -1, 0);
    world.setInput('second', -1, 0);
    run(world, 600);
    expect(first.hp).toBeCloseTo(first.maxHp - dmg);
    expect(first.rootUntil).toBeGreaterThan(world.now);
    expect(fx.some((f) => f.type === 'stun' && f.playerId === 'first')).toBe(true);
    expect(world.traps).toHaveLength(0); // spent
    const rootedAt = first.x;
    run(world, 300);
    expect(first.x).toBe(rootedAt);
    run(world, rootMs!);
    expect(first.x).toBeLessThan(rootedAt);
    expect(second.hp).toBe(second.maxHp);
  });

  it('disappears after durationMs when nobody steps on it', () => {
    const { world } = makeWorld();
    place(world, 'py', 'py', -6);
    world.load('py', GLYPH, 'at', 80, false);
    tap(world, 'py');
    run(world, durationMs! - 100);
    expect(world.traps).toHaveLength(1);
    run(world, 200);
    expect(world.traps).toHaveLength(0);
  });

  it('goes away with its owner', () => {
    const { world } = makeWorld();
    place(world, 'py', 'py', -6);
    world.load('py', GLYPH, 'at', 80, false);
    tap(world, 'py');
    world.removeFighter('py');
    expect(world.snapshot(0).traps).toEqual([]);
  });
});
