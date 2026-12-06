import type { EffectFactory } from '../game/types';
import { need } from './params';

/** Poisons whoever the shot hits: `poisonDps` damage a second for `poisonMs`. No attack uses it at the moment. */
export const poison: EffectFactory = (params) => {
  const poisonDps = need(params, 'poisonDps', 'poison');
  const poisonMs = need(params, 'poisonMs', 'poison');
  return {
    onHit(ctx, projectile, target) {
      ctx.poison(target, poisonDps, poisonMs, projectile.ownerId);
    },
  };
};
