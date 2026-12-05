import type { EffectFactory } from '../game/types';
import { need } from './params';

/** Leo's `>`: shoves the target along the shot. With `wallStunMs`, hitting a wall stuns. */
export const knockback: EffectFactory = (params) => {
  const distanceM = need(params, 'distanceM', 'knockback');
  const wallStunMs = need(params, 'wallStunMs', 'knockback');
  return {
    onHit(ctx, projectile, target) {
      const blocked = ctx.push(target, projectile.angle, distanceM);
      if (blocked && wallStunMs > 0) ctx.stun(target, wallStunMs);
    },
  };
};
