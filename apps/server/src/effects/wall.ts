import { segmentPointDistance } from '../game/math';
import type { EffectFactory } from '../game/types';
import { need } from './params';

/**
 * Grip's `∅` TRUNCATE wall: a straight wall `range` metres in front of Grip, across the aim direction. It stops every
 * projectile and every fighter (both sides) for `durationMs`. Enemies standing where it rises take the shot's damage
 * and are shoved out.
 */
export const wall: EffectFactory = (params) => {
  const lengthM = need(params, 'lengthM', 'wall');
  const thicknessM = need(params, 'thicknessM', 'wall');
  const durationMs = need(params, 'durationMs', 'wall');
  return {
    onFire(ctx, { owner, attack, angle, dmg }) {
      const nx = Math.cos(angle);
      const nz = Math.sin(angle);
      const x = owner.x + nx * attack.range;
      const z = owner.z + nz * attack.range;
      const half = lengthM / 2;
      const shape = { ax: x - nz * half, az: z + nx * half, bx: x + nz * half, bz: z - nx * half, halfThickness: thicknessM / 2, nx, nz };
      for (const enemy of ctx.enemiesOf(owner.id)) {
        const gap = segmentPointDistance(shape.ax, shape.az, shape.bx, shape.bz, enemy.x, enemy.z);
        if (gap < shape.halfThickness + ctx.radiusOf(enemy)) ctx.damage(enemy, dmg, owner.id);
      }
      ctx.addTrap({ type: 'wall', ownerId: owner.id, x, z, until: ctx.now + durationMs, radius: 0, dmg: 0, wall: shape });
    },
  };
};
