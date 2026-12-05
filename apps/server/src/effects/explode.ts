import type { EffectFactory } from '../game/types';
import { need } from './params';

/**
 * Ferris's `&` bomb: a slow throw that blows up where it stops (on a hit, at max range or against an
 * obstacle) and deals the shot's damage to every enemy within `blastM` of that spot. The enemy it hit
 * directly already took the damage and is not hit twice.
 */
export const explode: EffectFactory = (params) => {
  const blastM = need(params, 'blastM', 'explode');
  return {
    onEnd(ctx, projectile) {
      ctx.fx({ type: 'hit', x: Math.round(projectile.x * 100) / 100, z: Math.round(projectile.z * 100) / 100, value: 0, text: 'BOOM!' });
      for (const enemy of ctx.enemiesOf(projectile.ownerId)) {
        if (projectile.hit.has(enemy.id)) continue;
        // Body edge, so a big Bug at the edge of the blast still counts.
        const gap = Math.hypot(enemy.x - projectile.x, enemy.z - projectile.z) - ctx.radiusOf(enemy);
        if (gap <= blastM) ctx.damage(enemy, projectile.dmg, projectile.ownerId);
      }
    },
  };
};
