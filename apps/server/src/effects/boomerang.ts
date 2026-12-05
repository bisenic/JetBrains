import { angleTo } from '../game/math';
import type { EffectFactory } from '../game/types';
import { need, needGeometry } from './params';

/**
 * Kodee's lambda: pierces, so it hits on the way out and again on the way back (the return path itself is the
 * attack's `geometry.returnSpeedMps`, flown by the world). On the way back it pulls whoever it hits toward the owner.
 */
export const boomerang: EffectFactory = (params, attack) => {
  const pullM = need(params, 'pullM', 'boomerang');
  if (needGeometry(attack, 'projectile', 'boomerang').returnSpeedMps === undefined) {
    throw new Error(`data/attacks.json: ${attack.shape}: effect "boomerang" needs geometry.returnSpeedMps`);
  }
  return {
    onHit(ctx, projectile, target) {
      const owner = ctx.fighter(projectile.ownerId);
      if (projectile.returning && owner) ctx.push(target, angleTo(target.x, target.z, owner.x, owner.z), pullM);
      return 'keep';
    },
  };
};
