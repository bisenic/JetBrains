import { describe, expect, it } from 'vitest';
import { SHAPE_IDS, aimShapeOf, fanAngles, type GameData, type ShapeId } from '@sb/shared';
import { GLYPH, aimed, data, makeWorld, place, run } from './testkit';

/**
 * The aim indicator and the simulation must describe the same shot. The indicator draws `aimShapeOf(attack)`
 * (the Godot screen mirrors it, see apps/screen/tests). Here every attack is really fired at probe targets
 * placed just inside and just outside that drawn shape: inside must be hit, outside must be missed.
 * If the server starts using other numbers than the indicator, this fails.
 */

/** The real data on an empty, huge field, so only the attack's own geometry decides. */
const open: GameData = {
  ...data,
  event: { ...data.event, arena: { ...data.event.arena, halfWidthM: 80, halfDepthM: 80, obstacles: [], water: [] } },
};
const R = open.event.arena.playerRadiusM;
const EPS = 0.03;

/** Fire `shape` from the origin along +x at one target; true when the target lost HP. */
function hits(shape: ShapeId, x: number, z: number): boolean {
  const { world } = makeWorld(1, open);
  place(world, 'shooter', open.attacks[shape].character, 0, 0, 0);
  const target = place(world, 'target', shape === 'amp' || shape === 'try' ? 'kodee' : 'ferris', x, z);
  world.load('shooter', GLYPH, shape, 80, false);
  aimed(world, 'shooter', 0);
  run(world, 6000);
  return target.hp < target.maxHp;
}

const polar = (distance: number, angle: number): [number, number] => [Math.cos(angle) * distance, Math.sin(angle) * distance];

describe('aim indicator geometry = what the server really hits', () => {
  for (const shape of SHAPE_IDS) {
    const attack = open.attacks[shape];
    const aim = aimShapeOf(attack);
    const g = attack.geometry;

    if (!aim) {
      it(`${shape}: no indicator, and nothing travels`, () => {
        expect(['spot', 'wall', 'self', 'spin']).toContain(g.type);
        const { world } = makeWorld(1, open);
        place(world, 'shooter', attack.character, 0, 0, 0);
        world.load('shooter', GLYPH, shape, 80, false);
        aimed(world, 'shooter', 0);
        expect(world.projectiles).toHaveLength(0);
      });
      continue;
    }

    const half = aim.widthM / 2;

    it(`${shape}: reaches exactly as far as the line (${aim.lengthM} m)`, () => {
      // The far end: the line's length, plus the shot's round cap (or a bomb's blast where it lands), plus the
      // target's own body.
      const blastM = attack.effect.id === 'explode' ? attack.effect.params.blastM : undefined;
      const cap = blastM ?? half;
      expect(hits(shape, aim.lengthM + cap + R - EPS, 0)).toBe(true);
      expect(hits(shape, aim.lengthM + cap + R + EPS, 0)).toBe(false);
    });

    if ((g.type === 'projectile' && !g.homing && aim.coneHalfRad === 0) || g.type === 'beam') {
      it(`${shape}: is exactly as wide as the line (${aim.widthM} m)`, () => {
        expect(hits(shape, aim.lengthM / 2, half + R - EPS)).toBe(true);
        expect(hits(shape, aim.lengthM / 2, half + R + EPS)).toBe(false);
        expect(hits(shape, aim.lengthM / 2, -(half + R - EPS))).toBe(true);
        expect(hits(shape, aim.lengthM / 2, -(half + R + EPS))).toBe(false);
      });
    }

    if (g.type === 'projectile' && aim.coneHalfRad > 0) {
      it(`${shape}: the outer pellets fly along the two ticks`, () => {
        const angles = fanAngles(g, 0);
        expect(Math.min(...angles)).toBeCloseTo(-aim.coneHalfRad);
        expect(Math.max(...angles)).toBeCloseTo(aim.coneHalfRad);
        for (const side of [-1, 1]) {
          const edge = side * aim.coneHalfRad;
          expect(hits(shape, ...polar(aim.lengthM + half + R - EPS, edge))).toBe(true);
          expect(hits(shape, ...polar(aim.lengthM + half + R + EPS, edge))).toBe(false);
          // Beside the outer pellet's path, on the outside of the fan.
          const [mx, mz] = polar(aim.lengthM * 0.8, edge);
          const out = (offset: number): [number, number] => [mx - Math.sin(edge) * side * offset, mz + Math.cos(edge) * side * offset];
          expect(hits(shape, ...out(half + R - EPS))).toBe(true);
          expect(hits(shape, ...out(half + R + EPS))).toBe(false);
        }
      });
    }

    if (g.type === 'cone') {
      it(`${shape}: the cone ends at the two ticks`, () => {
        const distance = aim.lengthM / 2;
        const body = Math.asin(R / distance); // a body counts when its edge is inside
        for (const side of [-1, 1]) {
          expect(hits(shape, ...polar(distance, side * (aim.coneHalfRad + body - 0.01)))).toBe(true);
          expect(hits(shape, ...polar(distance, side * (aim.coneHalfRad + body + 0.01)))).toBe(false);
        }
      });
    }
  }
});
