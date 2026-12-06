/**
 * Writes the map into data/event.json (`arena.obstacles`, `arena.water`, `arena.scenery`) from the layout below.
 *
 *   pnpm exec tsx scripts/make-arena.ts
 *
 * The map is built from the big cliff pieces in assets/models/terrain/maze. A piece is listed once, as a model
 * at a spot with a turn; this script adds the solid shapes under it (kind "cliff": the screen draws the model,
 * the server only knows the shapes). Everything else (rocks, hills, trees, ponds) is listed as it is.
 *
 * Coordinates as in the game: x to the right, z toward the camera, metres, the centre is 0,0.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Shape = { x: number; z: number; toX?: number; toZ?: number; radiusM: number };
type Bar = [fromX: number, fromZ: number, toX: number, toZ: number, radiusM: number];

/**
 * The solid part of every cliff model, in its own space (x right, z front, the model's middle is 0,0), from
 * the cell maps in scripts/blender/build_cliffs.py. A shape is "everything within radiusM of a line".
 */
const FOOTPRINTS: Record<string, Bar[]> = {
  maze_1x1_01: [[0, 0, 0, 0, 0.5]],
  maze_1x2_01: [[-0.5, 0, 0.5, 0, 0.5]],
  maze_2x3_01: [[-0.5, 0, 0.5, 0, 1]],
  maze_2x3_02: [[-0.5, 0, 0.5, 0, 1]],
  maze_2x4_01: [[-1, 0, 1, 0, 1]],
  maze_2x4_02: [[-1, 0, 1, 0, 1]],
  maze_3x4_01: [[-0.5, 0, 0.5, 0, 1.5]],
  maze_3x4_02: [[-0.5, 0, 0.5, 0, 1.5]],
  // A bar down the left side and a bar along the front.
  maze_L_01: [
    [-0.75, -0.75, -0.75, 0.75, 0.75],
    [-0.75, 0.75, 0.75, 0.75, 0.75],
  ],
  // A bar along the back and a stem to the front.
  maze_T_01: [
    [-1.25, -0.75, 1.25, -0.75, 0.75],
    [0, -0.5, 0, 1, 0.5],
  ],
  // Back left, a full middle, front right.
  maze_S_01: [
    [-1.5, -1, 0, -1, 0.5],
    [-1.5, 0, 1.5, 0, 0.5],
    [0, 1, 1.5, 1, 0.5],
  ],
  // A bar along the back and two legs to the front; the opening faces the front.
  maze_U_01: [
    [-1.4, -0.9, 1.4, -0.9, 0.6],
    [-1.25, -0.75, -1.25, 0.75, 0.75],
    [1.25, -0.75, 1.25, 0.75, 0.75],
  ],
  maze_plus_01: [
    [-1, 0, 1, 0, 0.5],
    [0, -1, 0, 1, 0.5],
  ],
};

/** The playable rectangle: wide, to fill a 16:9 screen with the camera looking steeply down. */
const HALF_WIDTH_M = 21;
const HALF_DEPTH_M = 12.5;

/** [model, x, z, turn in degrees (anticlockwise seen from above)] */
const CLIFFS: [string, number, number, number][] = [
  // back row
  ['maze_T_01', 0, -9.5, 0],
  ['maze_3x4_02', -15, -8.5, 0],
  ['maze_2x3_01', 14, -9, 0],
  ['maze_2x4_02', -7.8, -9.3, 0],
  ['maze_1x2_01', 7.5, -8.6, 90],
  // around the middle, back half
  ['maze_L_01', -5.5, -3.5, 0],
  ['maze_2x4_01', 5.5, -4, 90],
  ['maze_2x3_02', -11.5, -4.4, 90],
  ['maze_U_01', 10.6, -4.5, 90],
  ['maze_S_01', 16.5, -4.5, 90],
  ['maze_plus_01', -17.5, -2, 0],
  // around the middle, front half (the back half turned around the centre)
  ['maze_L_01', 5.5, 3.5, 180],
  ['maze_2x4_02', -5.5, 4, 90],
  ['maze_2x3_01', 11.5, 4.4, 90],
  ['maze_U_01', -10.6, 4.5, 270],
  ['maze_S_01', -16.5, 4.5, 90],
  ['maze_plus_01', 17.5, 2, 0],
  // front row
  ['maze_U_01', 0, 9, 180],
  ['maze_3x4_01', 15, 8.5, 0],
  ['maze_2x3_02', -14, 9, 0],
  ['maze_2x4_01', 7.8, 9.3, 0],
  ['maze_1x2_01', -7.5, 8.6, 90],
  // single pillars that break the long sight lines
  ['maze_1x1_01', -1.5, -5.6, 0],
  ['maze_1x1_01', 1.5, 5.6, 0],
];

const OTHER: (Shape & { kind: 'rock' | 'hill' | 'tree' })[] = [
  { kind: 'rock', x: -2.8, z: -0.2, radiusM: 0.9 },
  { kind: 'rock', x: 2.8, z: 0.2, radiusM: 0.9 },
  { kind: 'rock', x: -10.8, z: 9.2, radiusM: 0.9 },
  { kind: 'rock', x: 10.8, z: -9.2, radiusM: 0.8 },
  { kind: 'rock', x: -8.6, z: 0, radiusM: 0.8 },
  { kind: 'rock', x: 8.6, z: 0, radiusM: 0.8 },
  { kind: 'hill', x: 19.2, z: -10.7, radiusM: 1.6 },
  { kind: 'hill', x: -19.2, z: 10.7, radiusM: 1.6 },
  { kind: 'tree', x: -20.3, z: -11.8, radiusM: 0.7 },
  { kind: 'tree', x: -3.7, z: -6.9, radiusM: 0.7 },
  { kind: 'tree', x: 3.7, z: 6.9, radiusM: 0.7 },
  { kind: 'tree', x: 20.3, z: 11.8, radiusM: 0.7 },
  { kind: 'tree', x: -20.2, z: 1.2, radiusM: 0.7 },
  { kind: 'tree', x: 20.2, z: -1.2, radiusM: 0.7 },
];

const WATER: Shape[] = [
  { x: -14.2, z: -0.5, toX: -13.8, toZ: 0.5, radiusM: 1.1 },
  { x: 13.8, z: -0.5, toX: 14.2, toZ: 0.5, radiusM: 1.1 },
];

const round = (n: number): number => Math.round(n * 100) / 100;

/** Model space to the arena: the same turn Godot gives a node with `rotation.y`. */
function turned(x: number, z: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) + z * Math.sin(a), -x * Math.sin(a) + z * Math.cos(a)];
}

const obstacles: (Shape & { kind: string })[] = [...OTHER];
const scenery: { model: string; x: number; z: number; yawDeg?: number }[] = [];
for (const [model, x, z, deg] of CLIFFS) {
  const bars = FOOTPRINTS[model];
  if (!bars) throw new Error(`no footprint for ${model}`);
  scenery.push({ model: `maze/${model}`, x, z, ...(deg ? { yawDeg: deg } : {}) });
  for (const [ax, az, bx, bz, radiusM] of bars) {
    const [fromX, fromZ] = turned(ax, az, deg);
    const [toX, toZ] = turned(bx, bz, deg);
    const shape: Shape & { kind: string } = { kind: 'cliff', x: round(x + fromX), z: round(z + fromZ), radiusM };
    if (ax !== bx || az !== bz) {
      shape.toX = round(x + toX);
      shape.toZ = round(z + toZ);
    }
    obstacles.push(shape);
  }
}

const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'event.json');
const textIn = readFileSync(file, 'utf8');
const start = textIn.indexOf('    "obstacles": [');
if (start < 0) throw new Error('data/event.json: "obstacles" not found in the arena block');
const eol = textIn.includes('\r\n') ? '\r\n' : '\n';
const row = (o: object): string => `      ${JSON.stringify(o).replace(/"([a-zA-Z]+)":/g, '"$1": ').replace(/,"/g, ', "')}`;
const block = (name: string, rows: object[], last: boolean): string =>
  [`    "${name}": [`, rows.map(row).join(`,${eol}`), `    ]${last ? '' : ','}`].join(eol);
const head = textIn
  .slice(0, start)
  .replace(/"halfWidthM": [\d.]+/, `"halfWidthM": ${HALF_WIDTH_M}`)
  .replace(/"halfDepthM": [\d.]+/, `"halfDepthM": ${HALF_DEPTH_M}`);
const textOut =
  head +
  [block('obstacles', obstacles, false), block('water', WATER, false), block('scenery', scenery, true), '  }', '}', ''].join(eol);
writeFileSync(file, textOut);
console.log(`data/event.json: ${obstacles.length} obstacles (${CLIFFS.length} cliff pieces), ${WATER.length} ponds`);
