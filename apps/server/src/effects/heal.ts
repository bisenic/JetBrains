import type { EffectFactory } from '../game/types';
import { need } from './params';

/** Idea's `✓` quick-fix: heals Idea, and in team modes every teammate within `teamRadiusM`. */
export const heal: EffectFactory = (params) => {
  const amount = need(params, 'amount', 'heal');
  const teamRadiusM = need(params, 'teamRadiusM', 'heal');
  return {
    onFire(ctx, { owner }) {
      ctx.heal(owner, amount);
      for (const ally of ctx.alliesOf(owner.id)) {
        if (Math.hypot(ally.x - owner.x, ally.z - owner.z) <= teamRadiusM) ctx.heal(ally, amount);
      }
    },
  };
};
