import { angleTo } from '../game/math';
import type { EffectFactory } from '../game/types';
import { need } from './params';

/** Gopher's `<-` channel pull: the hit enemy is yanked right next to Gopher. */
export const hook: EffectFactory = (params) => {
  const stopDistanceM = need(params, 'stopDistanceM', 'hook');
  return {
    onHit(ctx, projectile, target) {
      const owner = ctx.fighter(projectile.ownerId);
      if (!owner || !owner.alive || !target.alive) return;
      // Never closer than touching, so a big Bug is not pulled into Gopher.
      const stop = Math.max(stopDistanceM, ctx.radiusOf(owner) + ctx.radiusOf(target));
      const distance = Math.hypot(owner.x - target.x, owner.z - target.z);
      if (distance <= stop) return;
      ctx.push(target, angleTo(target.x, target.z, owner.x, owner.z), distance - stop);
    },
  };
};
