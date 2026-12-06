import type { EffectFactory, Fighter } from '../game/types';
import { enemiesInCone } from './cone';
import { need, needGeometry } from './params';

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Storm's chain lightning (`{}` and `$`): no projectile. The bolt strikes the nearest enemy Storm can see inside
 * the cone (geometry `rangeM`, `coneDeg`), then jumps from that target to every other enemy within `jumpM` of it
 * (body edge to body edge) for `dmgFactor` of the damage. Each arc is sent as `fx: chain` so the screen can draw
 * it. Nobody in the cone = the bolt goes straight ahead and hits nothing.
 */
export const chain: EffectFactory = (params, attack) => {
  const { rangeM, coneDeg } = needGeometry(attack, 'cone', 'chain');
  const jumpM = need(params, 'jumpM', 'chain');
  const dmgFactor = need(params, 'dmgFactor', 'chain');
  return {
    onFire(ctx, { owner, angle, dmg }) {
      let target: Fighter | undefined;
      let nearest = Infinity;
      for (const { enemy, distance } of enemiesInCone(ctx, owner, angle, rangeM, coneDeg)) {
        if (distance >= nearest || !ctx.lineOfSight(owner.x, owner.z, enemy.x, enemy.z)) continue;
        nearest = distance;
        target = enemy;
      }
      if (!target) {
        const x = owner.x + Math.cos(angle) * rangeM;
        const z = owner.z + Math.sin(angle) * rangeM;
        ctx.fx({ type: 'chain', x: round2(x), z: round2(z), playerId: owner.id });
        return;
      }
      // Who it jumps to is decided before any damage: a KO must not change the chain.
      const struck = target;
      const jumps = ctx.enemiesOf(owner.id).filter((enemy) => {
        if (enemy === struck) return false;
        // Body edge to body edge, so a big Bug next to the target still counts.
        const gap = Math.hypot(enemy.x - struck.x, enemy.z - struck.z) - ctx.radiusOf(enemy) - ctx.radiusOf(struck);
        return gap <= jumpM && ctx.lineOfSight(struck.x, struck.z, enemy.x, enemy.z);
      });
      ctx.fx({ type: 'chain', x: round2(struck.x), z: round2(struck.z), playerId: owner.id });
      ctx.damage(struck, dmg, owner.id);
      for (const enemy of jumps) {
        ctx.fx({ type: 'chain', x: round2(enemy.x), z: round2(enemy.z), playerId: struck.id });
        ctx.damage(enemy, dmg * dmgFactor, owner.id);
      }
    },
  };
};
