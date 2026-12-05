import type { EffectFactory } from '../game/types';
import { boomerang } from './boomerang';
import { need } from './params';

/** Kodee's `?.` safe call: a lambda boomerang, and every hit gives Kodee a shield that absorbs the next hit. */
export const boomerangShield: EffectFactory = (params, attack) => {
  const shieldMs = need(params, 'shieldMs', 'boomerang_shield');
  const base = boomerang(params, attack);
  return {
    onHit(ctx, projectile, target) {
      const owner = ctx.fighter(projectile.ownerId);
      if (owner) ctx.guard(owner, shieldMs);
      return base.onHit?.(ctx, projectile, target);
    },
  };
};
