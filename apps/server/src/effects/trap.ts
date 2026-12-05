import type { EffectFactory } from '../game/types';
import { need, needGeometry } from './params';

/**
 * Py's `@` decorator trap: a coiled snake on the ground `rangeM` in front of Py for `durationMs`.
 * The first enemy whose body touches its `radiusM` (both from the attack's geometry) is bitten for the shot's damage and rooted for `rootMs`.
 */
export const trap: EffectFactory = (params, attack) => {
  const { rangeM, radiusM } = needGeometry(attack, 'spot', 'trap');
  const durationMs = need(params, 'durationMs', 'trap');
  const rootMs = need(params, 'rootMs', 'trap');
  return {
    onFire(ctx, { owner, angle, dmg }) {
      ctx.addTrap({
        type: 'snake_trap',
        ownerId: owner.id,
        x: owner.x + Math.cos(angle) * rangeM,
        z: owner.z + Math.sin(angle) * rangeM,
        until: ctx.now + durationMs,
        radius: radiusM,
        dmg,
        wall: null,
        onEnter(context, placed, target) {
          context.damage(target, placed.dmg, placed.ownerId);
          context.root(target, rootMs);
          return 'remove';
        },
      });
    },
  };
};
