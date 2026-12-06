import { angleTo, rad, wrapAngle } from '../game/math';
import type { EffectContext, Fighter } from '../game/types';

export interface ConeHit {
  enemy: Fighter;
  /** Centre to centre, metres. */
  distance: number;
  /** From the owner to the enemy, radians. */
  direction: number;
}

/**
 * Every enemy of `owner` whose body is inside the cone in front of it: within `rangeM`, `coneDeg` wide around
 * `angle`. Wide bodies count when their edge is in the cone.
 */
export function enemiesInCone(ctx: EffectContext, owner: Fighter, angle: number, rangeM: number, coneDeg: number): ConeHit[] {
  const half = rad(coneDeg) / 2;
  const hits: ConeHit[] = [];
  for (const enemy of ctx.enemiesOf(owner.id)) {
    const distance = Math.hypot(enemy.x - owner.x, enemy.z - owner.z);
    if (distance > rangeM + ctx.radiusOf(enemy)) continue;
    const edge = distance > 0 ? Math.asin(Math.min(1, ctx.radiusOf(enemy) / distance)) : Math.PI;
    const direction = angleTo(owner.x, owner.z, enemy.x, enemy.z);
    if (Math.abs(wrapAngle(direction - angle)) > half + edge) continue;
    hits.push({ enemy, distance, direction });
  }
  return hits;
}
