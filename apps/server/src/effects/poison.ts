import type { EffectFactory } from '../game/types';
import { need } from './params';

/** Py's snake: poisons whoever it bites. (It curves toward enemies and bounces between them because of its geometry: `homing`, `bounces`.) */
export const poison: EffectFactory = (params) => {
  const poisonDps = need(params, 'poisonDps', 'poison');
  const poisonMs = need(params, 'poisonMs', 'poison');
  return {
    onHit(ctx, projectile, target) {
      ctx.poison(target, poisonDps, poisonMs, projectile.ownerId);
    },
  };
};
