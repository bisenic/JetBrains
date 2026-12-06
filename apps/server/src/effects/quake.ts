import type { EffectFactory } from '../game/types';
import { enemiesInCone } from './cone';
import { need, needGeometry } from './params';

/**
 * Linter's `Σ` ground slam: he strikes the ground and it breaks open in the cone in front of him (geometry `rangeM`,
 * `coneDeg`). Every enemy standing on it is hit and thrown into the air for `knockUpMs`: no moving, no firing.
 * `crackMs` (how long the broken ground stays visible) is only for the big screen.
 */
export const quake: EffectFactory = (params, attack) => {
  const { rangeM, coneDeg } = needGeometry(attack, 'cone', 'quake');
  const knockUpMs = need(params, 'knockUpMs', 'quake');
  need(params, 'crackMs', 'quake');
  return {
    onFire(ctx, { owner, angle, dmg }) {
      for (const { enemy } of enemiesInCone(ctx, owner, angle, rangeM, coneDeg)) {
        const dealt = ctx.damage(enemy, dmg, owner.id);
        if (dealt > 0 && enemy.alive) ctx.knockUp(enemy, knockUpMs);
      }
    },
  };
};
