import type { AttackGeometry, CharacterId, FxPayload, GameData, Glyph, ServerToScreen, ShapeId } from '@sb/shared';
import { loadData } from '../data';
import { mulberry32 } from './math';
import { TEST_ARENA } from './testArena';
import type { Fighter } from './types';
import { World } from './world';

/** Test helpers. Not used by the server itself. */

/** data/ exactly as the server loads it. */
export const realData: GameData = loadData();
/**
 * What the simulation tests run on: the real data, but one drawing = the attack's own `charges`
 * (`ammoMultiplier` 1), so their counts read like attacks.json (world.test.ts covers the multiplier itself),
 * and the fixed test arena instead of the map in data/event.json.
 */
export const data: GameData = {
  ...realData,
  event: { ...realData.event, arena: TEST_ARENA, drawing: { ...realData.event.drawing, ammoMultiplier: 1 } },
};
/**
 * `data` with Leo's `>>` turned into a seeker: a homing projectile that bounces between targets and poisons them.
 * No attack in data/attacks.json uses `homing`, `bounces`, `lifeMs`, `fovDeg` or the `poison` effect at the
 * moment, so their tests run on this.
 */
export function seekerData(change: { lifeMs?: number; bounces?: number; bounceRangeM?: number } = {}): GameData {
  const shr: GameData['attacks'][ShapeId] = {
    ...data.attacks.shr,
    kind: 'stack',
    charges: 3,
    intervalMs: 600,
    dmg: { min: 8, max: 14 },
    geometry: {
      type: 'projectile', rangeM: 16, radiusM: 0.5, speedMps: 11, lifeMs: 5000, bounces: 5, bounceRangeM: 6,
      homing: { seekRangeM: 9, turnRateDeg: 180, fovDeg: 100 },
      ...change,
    },
    effect: { id: 'poison', params: { poisonDps: 2, poisonMs: 3000 } },
  };
  return { ...data, attacks: { ...data.attacks, shr } };
}

export const GLYPH: Glyph = { strokes: [[0, 0, 255, 255]] };
export const STEP_MS = 50;
/** A line across the test arena that is clear of every obstacle. */
export const LANE_Z = -9;

/** An attack's geometry, checked to be of the expected type (tests read the same numbers the server does). */
export function geometryOf<T extends AttackGeometry['type']>(shape: ShapeId, type: T): Extract<AttackGeometry, { type: T }> {
  const { geometry } = data.attacks[shape];
  if (geometry.type !== type) throw new Error(`${shape} is "${geometry.type}", not "${type}"`);
  return geometry as Extract<AttackGeometry, { type: T }>;
}

export function makeWorld(seed = 1, gameData: GameData = data) {
  const fx: FxPayload[] = [];
  const glyphs: ServerToScreen['glyph'][] = [];
  const world = new World({
    data: gameData,
    now: 1000,
    rng: mulberry32(seed),
    events: { fx: (payload) => fx.push(payload), glyph: (payload) => glyphs.push(payload) },
  });
  return { world, fx, glyphs };
}

/** Add a fighter at an exact spot, facing `rot`, without the spawn shield. */
export function place(world: World, id: string, character: CharacterId, x: number, z = LANE_Z, rot = 0): Fighter {
  const fighter = world.addFighter({ id, name: id, color: '#ffffff', character: data.characters[character] });
  fighter.x = x;
  fighter.z = z;
  fighter.rot = rot;
  fighter.shieldUntil = 0;
  return fighter;
}

export function run(world: World, ms: number): void {
  for (let elapsed = 0; elapsed < ms; elapsed += STEP_MS) world.step(STEP_MS);
}

export function tap(world: World, id: string): void {
  world.fireDown(id);
  world.fireUp(id);
}

export function aimed(world: World, id: string, angle: number): void {
  world.fireDown(id);
  world.aim(id, angle);
  world.fireUp(id, angle);
}
