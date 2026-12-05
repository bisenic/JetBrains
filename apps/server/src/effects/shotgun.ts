import type { EffectFactory } from '../game/types';
import { need } from './params';

/**
 * Grip's `Σ`: the fan of pellets is the attack's geometry (`pellets`, `spreadDeg`); each pellet is a normal hit, and
 * the fan spreads out, so the closer the target, the more pellets land. This effect shoves a target straight back
 * `knockbackM` once per volley, however many pellets hit it.
 */
export const shotgun: EffectFactory = (params) => {
  const knockbackM = need(params, 'knockbackM', 'shotgun');
  return {
    onHit(ctx, projectile, target) {
      const { volley } = projectile;
      if (volley.shoved.has(target.id)) return;
      volley.shoved.add(target.id);
      ctx.push(target, volley.angle, knockbackM); // straight away from Grip
    },
  };
};
