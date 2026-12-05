import { angleTo } from '../game/math';
import type { EffectFactory } from '../game/types';
import { need } from './params';

/**
 * Kodee's lambda: flies to max range, comes back to its owner and hits on both passes.
 * On the way back it pulls whoever it hits toward the owner.
 */
export const boomerang: EffectFactory = (params) => {
  const returnSpeed = need(params, 'returnSpeed', 'boomerang');
  const pullM = need(params, 'pullM', 'boomerang');
  return {
    onExpire(_ctx, projectile) {
      if (projectile.returning) return;
      projectile.returning = true;
      projectile.speed = returnSpeed;
      projectile.range = Infinity;
      projectile.hit.clear(); // the return pass can hit the same enemy again
      return 'keep';
    },
    onTick(ctx, projectile, dtS) {
      if (!projectile.returning) return;
      const owner = ctx.fighter(projectile.ownerId);
      if (!owner || !owner.alive) return 'remove';
      const distance = Math.hypot(owner.x - projectile.x, owner.z - projectile.z);
      if (distance <= ctx.playerRadiusM + projectile.speed * dtS) return 'remove'; // caught
      projectile.angle = angleTo(projectile.x, projectile.z, owner.x, owner.z);
    },
    onHit(ctx, projectile, target) {
      const owner = ctx.fighter(projectile.ownerId);
      if (projectile.returning && owner) ctx.push(target, angleTo(target.x, target.z, owner.x, owner.z), pullM);
      return 'keep';
    },
  };
};
