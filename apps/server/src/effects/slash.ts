import { angleTo, rad, wrapAngle } from '../game/math';
import type { EffectFactory } from '../game/types';
import { need, needGeometry } from './params';

/**
 * Gopher's `<-` channel slash: a short melee sweep. Every enemy whose body is inside the cone (geometry `rangeM`,
 * `coneDeg`) is hit and shoved `knockbackM` straight away from Gopher.
 */
export const slash: EffectFactory = (params, attack) => {
  const { rangeM, coneDeg } = needGeometry(attack, 'cone', 'slash');
  const half = rad(coneDeg) / 2;
  const knockbackM = need(params, 'knockbackM', 'slash');
  return {
    onFire(ctx, { owner, angle, dmg }) {
      for (const enemy of ctx.enemiesOf(owner.id)) {
        const distance = Math.hypot(enemy.x - owner.x, enemy.z - owner.z);
        if (distance > rangeM + ctx.radiusOf(enemy)) continue;
        // Wide bodies count when their edge is in the cone.
        const edge = distance > 0 ? Math.asin(Math.min(1, ctx.radiusOf(enemy) / distance)) : Math.PI;
        const direction = angleTo(owner.x, owner.z, enemy.x, enemy.z);
        if (Math.abs(wrapAngle(direction - angle)) > half + edge) continue;
        const dealt = ctx.damage(enemy, dmg, owner.id);
        if (dealt > 0 && enemy.alive && knockbackM > 0) ctx.push(enemy, distance > 0 ? direction : angle, knockbackM);
      }
    },
  };
};
