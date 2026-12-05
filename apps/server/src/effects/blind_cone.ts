import { angleTo, rad, wrapAngle } from '../game/math';
import type { EffectFactory } from '../game/types';
import { need } from './params';

/** Idea's `!` inspection flash: every enemy in the cone (`range` metres, `coneDeg` wide) is hit and blinded. */
export const blindCone: EffectFactory = (params) => {
  const half = rad(need(params, 'coneDeg', 'blind_cone')) / 2;
  const blindMs = need(params, 'blindMs', 'blind_cone');
  return {
    onFire(ctx, { owner, attack, angle, dmg }) {
      for (const enemy of ctx.enemiesOf(owner.id)) {
        const distance = Math.hypot(enemy.x - owner.x, enemy.z - owner.z);
        if (distance > attack.range + ctx.radiusOf(enemy)) continue;
        // Wide bodies count when their edge is in the cone.
        const edge = distance > 0 ? Math.asin(Math.min(1, ctx.radiusOf(enemy) / distance)) : Math.PI;
        if (Math.abs(wrapAngle(angleTo(owner.x, owner.z, enemy.x, enemy.z) - angle)) > half + edge) continue;
        const dealt = ctx.damage(enemy, dmg, owner.id);
        if (dealt > 0 && enemy.alive) ctx.blind(enemy, blindMs);
      }
    },
  };
};
