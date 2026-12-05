import type { EffectFactory, Fighter } from '../game/types';
import { need } from './params';

/** Storm's bolts: each hit jumps to one more enemy within `jumpM` of the target for `dmgFactor` of the damage. */
export const chain: EffectFactory = (params) => {
  const jumpM = need(params, 'jumpM', 'chain');
  const dmgFactor = need(params, 'dmgFactor', 'chain');
  return {
    onHit(ctx, projectile, target) {
      let next: Fighter | undefined;
      let best = Infinity;
      for (const enemy of ctx.enemiesOf(projectile.ownerId)) {
        if (enemy === target) continue;
        // Body edge to body edge, so a big Bug next to the target still counts.
        const gap = Math.hypot(enemy.x - target.x, enemy.z - target.z) - ctx.radiusOf(enemy) - ctx.radiusOf(target);
        if (gap <= jumpM && gap < best) {
          best = gap;
          next = enemy;
        }
      }
      if (next) ctx.damage(next, projectile.dmg * dmgFactor, projectile.ownerId);
    },
  };
};
