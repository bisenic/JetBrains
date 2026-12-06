import type { EffectFactory } from '../game/types';
import { enemiesInCone } from './cone';
import { need, needGeometry } from './params';

/**
 * Gopher's `<-` channel slash: a short melee sweep. Every enemy whose body is inside the cone (geometry `rangeM`,
 * `coneDeg`) is hit and shoved `knockbackM` straight away from Gopher.
 */
export const slash: EffectFactory = (params, attack) => {
  const { rangeM, coneDeg } = needGeometry(attack, 'cone', 'slash');
  const knockbackM = need(params, 'knockbackM', 'slash');
  return {
    onFire(ctx, { owner, angle, dmg }) {
      for (const { enemy, distance, direction } of enemiesInCone(ctx, owner, angle, rangeM, coneDeg)) {
        const dealt = ctx.damage(enemy, dmg, owner.id);
        if (dealt > 0 && enemy.alive && knockbackM > 0) ctx.push(enemy, distance > 0 ? direction : angle, knockbackM);
      }
    },
  };
};
