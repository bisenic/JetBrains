import { rad } from '../game/math';
import type { EffectFactory } from '../game/types';
import { need } from './params';
import { steerToNearest } from './steer';

/** Gopher's `go`: every shot is a mini gopher that runs at the nearest enemy and bites (a sharp homing shot). */
export const miniGopher: EffectFactory = (params) => {
  const seekRangeM = need(params, 'seekRangeM', 'mini_gopher');
  const turnRate = rad(need(params, 'turnRateDeg', 'mini_gopher'));
  return {
    onTick(ctx, projectile, dtS) {
      steerToNearest(ctx, projectile, dtS, seekRangeM, turnRate);
    },
  };
};
