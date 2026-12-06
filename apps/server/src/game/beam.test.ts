import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, aimed, data, geometryOf, makeWorld, place, run, tap } from './testkit';

describe('laser (Idea !): geometry beam', () => {
  const beam = geometryOf('bang', 'beam');
  const R = data.event.arena.playerRadiusM;

  it('hits everyone on the line on every tick, nobody beside it', () => {
    const { world } = makeWorld();
    const idea = place(world, 'idea', 'idea', -8);
    const first = place(world, 'first', 'kodee', -5);
    const second = place(world, 'second', 'idea', -8 + beam.rangeM - 0.5, LANE_Z + 0.4);
    const beside = place(world, 'beside', 'leo', -4, LANE_Z + beam.widthM / 2 + R + 0.1);
    world.load('idea', GLYPH, 'bang', 80, false);
    const dmg = idea.loaded[0]?.shots[0]?.dmg ?? 0;
    aimed(world, 'idea', 0);
    expect(world.projectiles).toHaveLength(0);
    expect(first.hp).toBeCloseTo(first.maxHp - dmg); // the first tick is instant
    run(world, beam.ticks * beam.tickMs);
    for (const hit of [first, second]) expect(hit.hp).toBeCloseTo(hit.maxHp - dmg * beam.ticks);
    expect(beside.hp).toBe(beside.maxHp);
    expect(world.zones).toHaveLength(0);
  });

  it('is sent to the screen with the point where it ends, and keeps its direction while Idea moves', () => {
    const { world } = makeWorld();
    const idea = place(world, 'idea', 'idea', -8);
    world.load('idea', GLYPH, 'bang', 80, false);
    aimed(world, 'idea', 0);
    expect(world.snapshot(0).projectiles).toEqual([
      { id: 'z1', glyphId: 'g1', shape: 'bang', x: -8 + beam.rangeM, z: LANE_Z, rot: 0, ownerId: 'idea' },
    ]);
    world.setInput('idea', 0, -1);
    run(world, beam.tickMs);
    const [zone] = world.snapshot(0).projectiles;
    expect(zone?.z).toBeCloseTo(idea.z, 1);
    expect(zone?.x).toBeCloseTo(idea.x + beam.rangeM, 1);
  });

  it('Idea cannot fire again while the laser is on, and can right after', () => {
    const { world } = makeWorld();
    const idea = place(world, 'idea', 'idea', -8);
    world.load('idea', GLYPH, 'bang', 80, false);
    world.load('idea', GLYPH, 'bang', 80, false);
    tap(world, 'idea');
    run(world, beam.tickMs);
    tap(world, 'idea');
    run(world, beam.tickMs);
    expect(idea.loaded[0]?.shots).toHaveLength(1);
    run(world, data.attacks.bang.intervalMs);
    tap(world, 'idea');
    expect(idea.loaded).toHaveLength(0);
    expect(world.zones).toHaveLength(1);
  });

  it('held FIRE: the laser starts on the drag, turns with it, and the next charge takes over until release', () => {
    const { world } = makeWorld();
    const idea = place(world, 'idea', 'idea', -8);
    for (let i = 0; i < 3; i += 1) world.load('idea', GLYPH, 'bang', 80, false);
    const shots = (): number => idea.loaded.reduce((n, e) => n + e.shots.length, 0);
    const before = shots();
    world.fireDown('idea');
    world.aim('idea', 0);
    run(world, 50);
    expect(world.zones).toHaveLength(1);
    expect(shots()).toBe(before - 1);
    // Dragging turns the beam, no faster than turnRateDeg.
    world.aim('idea', Math.PI / 2);
    run(world, 100);
    const turned = world.zones[0]?.angle ?? 0;
    expect(turned).toBeGreaterThan(0);
    expect(turned).toBeLessThan(Math.PI / 2);
    world.aim('idea', Math.PI / 2);
    run(world, 300);
    // It turns slowly: exactly turnRateDeg per second, never jumping to the finger.
    const rate = ((beam.turnRateDeg ?? 360) * Math.PI) / 180;
    expect(world.zones[0]?.angle).toBeCloseTo(Math.min(Math.PI / 2, rate * 0.4), 5);
    // Still held when the charge runs out: the next one starts by itself where the last one pointed and keeps
    // turning toward the finger.
    run(world, beam.ticks * beam.tickMs);
    expect(shots()).toBe(before - 2);
    expect(world.zones).toHaveLength(1);
    run(world, 200);
    expect(world.zones[0]?.angle).toBeCloseTo(Math.PI / 2, 5);
    // Letting go fires nothing more; the beam that is on finishes, then nothing follows.
    world.fireUp('idea', Math.PI / 2);
    expect(shots()).toBe(before - 2);
    run(world, 2 * beam.ticks * beam.tickMs);
    expect(world.zones).toHaveLength(0);
    expect(shots()).toBe(before - 2);
  });

  it('a quick tap still fires exactly one whole charge', () => {
    const { world } = makeWorld();
    const idea = place(world, 'idea', 'idea', -8);
    world.load('idea', GLYPH, 'bang', 80, false);
    world.load('idea', GLYPH, 'bang', 80, false);
    tap(world, 'idea');
    run(world, 3 * beam.ticks * beam.tickMs);
    expect(idea.loaded.reduce((n, e) => n + e.shots.length, 0)).toBe(1);
  });

  it('stops at an obstacle: nothing behind a rock is hit', () => {
    const { world } = makeWorld();
    // Any round rock with a free lane along x: 4 m in front of it for Idea, 1 m behind it for the hidden target.
    const obstacles = data.event.arena.obstacles;
    const laneIsFree = (rock: (typeof obstacles)[number]): boolean =>
      obstacles.every((o) => {
        if (o === rock) return true;
        const fromX = rock.x - 4;
        const toX = rock.x + rock.radiusM + 1;
        for (let i = 0; i <= 20; i += 1) {
          const ox = o.x + (((o.toX ?? o.x) - o.x) * i) / 20;
          const oz = o.z + (((o.toZ ?? o.z) - o.z) * i) / 20;
          const dx = ox - Math.min(Math.max(ox, fromX), toX);
          if (Math.hypot(dx, oz - rock.z) < o.radiusM + 1) return false;
        }
        return true;
      });
    const rock = obstacles.find((o) => o.kind === 'rock' && o.toX === undefined && laneIsFree(o));
    if (!rock) throw new Error('data/event.json: expected a round rock with a free lane along x');
    place(world, 'idea', 'idea', rock.x - 4, rock.z);
    const hidden = place(world, 'hidden', 'kodee', rock.x + rock.radiusM + 1, rock.z);
    world.load('idea', GLYPH, 'bang', 80, false);
    aimed(world, 'idea', 0);
    run(world, beam.ticks * beam.tickMs);
    expect(hidden.hp).toBe(hidden.maxHp);
    const end = world.beamEnd(rock.x - 4, rock.z, 0, beam.rangeM);
    expect(end.x).toBeCloseTo(rock.x - rock.radiusM, 1);
  });

  it('a stunned or dead Idea stops the laser', () => {
    const { world } = makeWorld();
    const idea = place(world, 'idea', 'idea', -8);
    const target = place(world, 'target', 'kodee', -5);
    world.load('idea', GLYPH, 'bang', 80, false);
    const dmg = idea.loaded[0]?.shots[0]?.dmg ?? 0;
    tap(world, 'idea');
    world.stun(idea, 2000);
    run(world, beam.ticks * beam.tickMs);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg);
    expect(world.zones).toHaveLength(0);
  });
});
