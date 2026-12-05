import { angleTo } from '../game/math';
import type { EffectFactory } from '../game/types';
import { need, needGeometry } from './params';

/**
 * Air's tornado (`@`, `∞`): the geometry (`spin`) does the hitting on every tick; this shoves each enemy it hit
 * `pushM` away from Air, or pulls it toward Air when `pushM` is negative (never past touching Air).
 */
export const whirlwind: EffectFactory = (params, attack) => {
  needGeometry(attack, 'spin', 'whirlwind');
  const pushM = need(params, 'pushM', 'whirlwind');
  return {
    onZoneHit(ctx, zone, target) {
      const owner = ctx.fighter(zone.ownerId);
      if (!owner || !owner.alive || !target.alive || pushM === 0) return;
      const distance = Math.hypot(target.x - owner.x, target.z - owner.z);
      const away = distance > 0 ? angleTo(owner.x, owner.z, target.x, target.z) : zone.angle;
      if (pushM > 0) {
        ctx.push(target, away, pushM);
        return;
      }
      const room = distance - (ctx.radiusOf(owner) + ctx.radiusOf(target));
      if (room > 0) ctx.push(target, away + Math.PI, Math.min(-pushM, room));
    },
  };
};
