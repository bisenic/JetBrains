import { describe, expect, it } from 'vitest';
import { touchesShape } from './math';
import { makeWorld, realData } from './testkit';

/** The map in data/event.json itself (the other simulation tests run on the fixed test arena). */
const { arena } = realData.event;
const shapes = [...arena.obstacles, ...arena.water];
const STEP = 0.25;

/** Grid cells a fighter can stand on: inside the arena and off every obstacle and pond. */
function freeCells(): { free: boolean[][]; cols: number; rows: number } {
  const cols = Math.floor((2 * arena.halfWidthM) / STEP) + 1;
  const rows = Math.floor((2 * arena.halfDepthM) / STEP) + 1;
  const free: boolean[][] = [];
  for (let r = 0; r < rows; r += 1) {
    free.push([]);
    for (let c = 0; c < cols; c += 1) {
      const x = -arena.halfWidthM + c * STEP;
      const z = -arena.halfDepthM + r * STEP;
      const inside = Math.abs(x) <= arena.halfWidthM - arena.playerRadiusM && Math.abs(z) <= arena.halfDepthM - arena.playerRadiusM;
      free[r]!.push(inside && !shapes.some((shape) => touchesShape(shape, x, z, arena.playerRadiusM)));
    }
  }
  return { free, cols, rows };
}

describe('the map in data/event.json', () => {
  it('has no sealed pockets: a fighter can walk from any free spot to any other', () => {
    const { free, cols, rows } = freeCells();
    const total = free.flat().filter(Boolean).length;
    // From the centre of the arena, which the map keeps open.
    const queue: [number, number][] = [[Math.floor(rows / 2), Math.floor(cols / 2)]];
    expect(free[queue[0]![0]]![queue[0]![1]]).toBe(true);
    const seen = free.map((row) => row.map(() => false));
    seen[queue[0]![0]]![queue[0]![1]] = true;
    let reached = 0;
    while (queue.length > 0) {
      const [r, c] = queue.pop()!;
      reached += 1;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nc < 0 || nr >= rows || nc >= cols || seen[nr]![nc] || !free[nr]![nc]) continue;
        seen[nr]![nc] = true;
        queue.push([nr, nc]);
      }
    }
    expect(reached).toBe(total);
    // Still an arena, not a corridor: most of the floor is walkable.
    expect(total / (cols * rows)).toBeGreaterThan(0.5);
  });

  it('spawns a full match apart, inside the arena and off the obstacles', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { world } = makeWorld(seed, realData);
      const ids = realData.event.enabledCharacters.slice(0, realData.event.maxPlayers);
      const fighters = ids.map((id) => world.addFighter({ id, name: id, color: '#fff', character: realData.characters[id] }));
      for (const f of fighters) {
        expect(Math.abs(f.x)).toBeLessThan(arena.halfWidthM);
        expect(Math.abs(f.z)).toBeLessThan(arena.halfDepthM);
        for (const shape of shapes) expect(touchesShape(shape, f.x, f.z, arena.playerRadiusM)).toBe(false);
      }
    }
  });

  it('every cliff model has its solid shapes, and every solid cliff shape lies under a model', () => {
    const models = arena.scenery ?? [];
    const cliffs = arena.obstacles.filter((o) => o.kind === 'cliff');
    expect(models.length).toBeGreaterThan(0);
    for (const model of models) {
      expect(cliffs.some((c) => Math.hypot(c.x - model.x, c.z - model.z) < 2.5)).toBe(true);
    }
    for (const cliff of cliffs) {
      expect(models.some((m) => Math.hypot(cliff.x - m.x, cliff.z - m.z) < 2.5)).toBe(true);
    }
  });
});
