import type { EffectFactory } from '../game/types';
import { need } from './params';

/** Ferris's `&` borrow: takes one loaded charge from the target, or slows it if it had none. */
export const steal: EffectFactory = (params) => {
  const slowPct = need(params, 'slowPct', 'steal');
  const slowMs = need(params, 'slowMs', 'steal');
  return {
    onHit(ctx, projectile, target) {
      const owner = ctx.fighter(projectile.ownerId);
      if (!owner || !ctx.stealCharge(target, owner)) ctx.slow(target, slowPct, slowMs);
    },
  };
};
