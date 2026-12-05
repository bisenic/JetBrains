import type { EffectFactory } from '../game/types';
import { need } from './params';

/**
 * Py's `@` decorator trap: a coiled snake on the ground `range` metres in front of Py for `durationMs`.
 * The first enemy whose body touches its `radius` is bitten for the shot's damage and rooted for `rootMs`.
 */
export const trap: EffectFactory = (params) => {
  const durationMs = need(params, 'durationMs', 'trap');
  const rootMs = need(params, 'rootMs', 'trap');
  return {
    onFire(ctx, { owner, attack, angle, dmg }) {
      ctx.addTrap({
        type: 'snake_trap',
        ownerId: owner.id,
        x: owner.x + Math.cos(angle) * attack.range,
        z: owner.z + Math.sin(angle) * attack.range,
        until: ctx.now + durationMs,
        radius: attack.radius,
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
