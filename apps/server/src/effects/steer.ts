import { angleTo, turnToward } from '../game/math';
import type { EffectContext, Fighter, Projectile } from '../game/types';

/** Turn a projectile toward the nearest enemy of its owner within `seekRangeM`, at most `turnRate` rad/s. */
export function steerToNearest(
  ctx: EffectContext,
  projectile: Projectile,
  dtS: number,
  seekRangeM: number,
  turnRate: number,
): void {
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
}
