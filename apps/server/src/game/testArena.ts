import type { GameData } from '@sb/shared';

/**
 * The arena the simulation tests run on: a frozen copy of the first meadow map. Tests place fighters at fixed
 * spots (the lane at z = -9, the centre, ...), so they must not move when data/event.json gets a new map.
 * The real map has its own checks in realArena.test.ts.
 */
export const TEST_ARENA: GameData['event']['arena'] = {
  name: 'meadow',
  halfWidthM: 15,
  halfDepthM: 12.5,
  moveSpeedMps: 5,
  playerRadiusM: 0.5,
  obstacles: [
    {kind: 'hill', x: -12, z: -5, radiusM: 2},
    {kind: 'hill', x: 11.5, z: 9, radiusM: 2},
    {kind: 'rock', x: -7, z: 1.5, toX: -6, toZ: 1.5, radiusM: 2},
    {kind: 'rock', x: 11.2, z: -4.6, toX: 12, toZ: -4, radiusM: 1.5},
    {kind: 'rock', x: 4.1, z: 6.7, toX: 4.9, toZ: 7.3, radiusM: 1.5},
    {kind: 'rock', x: 6.6, z: -1.2, radiusM: 1.5},
    {kind: 'rock', x: -3, z: 8.5, radiusM: 1.5},
    {kind: 'rock', x: 11.5, z: 1.5, radiusM: 0.9},
    {kind: 'rock', x: 13, z: 5, radiusM: 0.9},
    {kind: 'wall', x: 4.5, z: -5.5, toX: 7.5, toZ: -5.5, radiusM: 0.45},
    {kind: 'wall', x: 3.8, z: 1, toX: 3.8, toZ: 3.5, radiusM: 0.45},
    {kind: 'wall', x: -1.5, z: 4.5, toX: 1, toZ: 4.5, radiusM: 0.45},
    {kind: 'wall', x: -9.5, z: 6, toX: -7, toZ: 8.5, radiusM: 0.45},
    {kind: 'tree', x: -6, z: -4.2, radiusM: 0.7},
    {kind: 'tree', x: -5, z: -5.2, radiusM: 0.7},
    {kind: 'tree', x: -12, z: 5, radiusM: 0.7},
    {kind: 'tree', x: -11, z: 10.5, radiusM: 0.7},
    {kind: 'tree', x: -12.2, z: 9.4, radiusM: 0.7},
    {kind: 'tree', x: 8, z: 10.8, radiusM: 0.7},
    {kind: 'tree', x: 0.5, z: 10.5, radiusM: 0.7},
  ],
  water: [
    {x: -2.2, z: -3.2, toX: -0.8, toZ: -3.9, radiusM: 1.1},
    {x: 8, z: 4.5, toX: 9.5, toZ: 5.2, radiusM: 1.1},
  ],
};
