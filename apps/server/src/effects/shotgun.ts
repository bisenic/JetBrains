import { rad } from '../game/math';
import type { EffectFactory, Projectile } from '../game/types';
import { need } from './params';

/**
 * Grip's `Σ`: a fan of pellets, each a normal hit. The fan spreads out, so the closer the target, the more pellets
 * land. A target is shoved straight back `knockbackM` once per volley, however many pellets hit it.
 */
export const shotgun: EffectFactory = (params) => {
  const pellets = Math.max(1, Math.round(need(params, 'pellets', 'shotgun')));
  const spread = rad(need(params, 'spreadDeg', 'shotgun'));
  const knockbackM = need(params, 'knockbackM', 'shotgun');
  /** Pellet -> its volley: the aim direction and the targets it already shoved. */
  const volleys = new WeakMap<Projectile, { angle: number; shoved: Set<string> }>();
  return {
    onFire(ctx, fire) {
      const volley = { angle: fire.angle, shoved: new Set<string>() };
      for (let i = 0; i < pellets; i += 1) {
        const offset = pellets === 1 ? 0 : spread * (i / (pellets - 1) - 0.5);
        volleys.set(ctx.spawnProjectile(fire, fire.angle + offset), volley);
      }
      return 'handled';
    },
    onHit(ctx, projectile, target) {
      const volley = volleys.get(projectile);
      if (!volley || volley.shoved.has(target.id)) return;
      volley.shoved.add(target.id);
      ctx.push(target, volley.angle, knockbackM); // straight away from Grip
    },
  };
};
