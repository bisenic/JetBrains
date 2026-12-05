import { angleTo, rad, turnToward } from '../game/math';
import type { EffectFactory, Fighter } from '../game/types';
import { need } from './params';

/** Py's snake: curves toward the nearest enemy, then poisons whoever it bites. */
export const homingPoison: EffectFactory = (params) => {
  const seekRangeM = need(params, 'seekRangeM', 'homing_poison');
  const turnRate = rad(need(params, 'turnRateDeg', 'homing_poison'));
  const poisonDps = need(params, 'poisonDps', 'homing_poison');
  const poisonMs = need(params, 'poisonMs', 'homing_poison');
  return {
    onTick(ctx, projectile, dtS) {
      let nearest: Fighter | undefined;
      let best = seekRangeM;
      for (const enemy of ctx.enemiesOf(projectile.ownerId)) {
        const distance = Math.hypot(enemy.x - projectile.x, enemy.z - projectile.z);
        if (distance <= best) {
          best = distance;
          nearest = enemy;
        }
      }
      if (!nearest) return;
      const wanted = angleTo(projectile.x, projectile.z, nearest.x, nearest.z);
      projectile.angle = turnToward(projectile.angle, wanted, turnRate * dtS);
    },
    onHit(ctx, projectile, target) {
      ctx.poison(target, poisonDps, poisonMs, projectile.ownerId);
    },
  };
};
