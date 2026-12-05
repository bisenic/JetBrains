import { rad } from '../game/math';
import type { EffectFactory } from '../game/types';
import { need } from './params';
import { steerToNearest } from './steer';

/** Py's snake: curves toward the nearest enemy, then poisons whoever it bites. */
export const homingPoison: EffectFactory = (params) => {
  const seekRangeM = need(params, 'seekRangeM', 'homing_poison');
  const turnRate = rad(need(params, 'turnRateDeg', 'homing_poison'));
  const poisonDps = need(params, 'poisonDps', 'homing_poison');
  const poisonMs = need(params, 'poisonMs', 'homing_poison');
  return {
    onTick(ctx, projectile, dtS) {
      steerToNearest(ctx, projectile, dtS, seekRangeM, turnRate);
    },
    onHit(ctx, projectile, target) {
      ctx.poison(target, poisonDps, poisonMs, projectile.ownerId);
    },
  };
};
