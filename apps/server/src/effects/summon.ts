import type { EffectFactory } from '../game/types';
import { need, needGeometry } from './params';

/**
 * Py's `~`: a snake appears `rangeM` in front of Py, with a body of `radiusM` (both from the attack's geometry)
 * and `hp` of its own. It slithers at `slitherMps` to the nearest enemy and bites every `biteMs` for the shot's
 * damage, which counts as Py's. It is gone after `lifeMs`, when it is killed, or when Py is knocked out.
 */
export const summon: EffectFactory = (params, attack) => {
  const { rangeM, radiusM } = needGeometry(attack, 'spot', 'summon');
  const hp = need(params, 'hp', 'summon');
  const lifeMs = need(params, 'lifeMs', 'summon');
  const biteMs = need(params, 'biteMs', 'summon');
  const mps = need(params, 'slitherMps', 'summon');
  return {
    onFire(ctx, { owner, angle, dmg }) {
      ctx.summon(owner, {
        x: owner.x + Math.cos(angle) * rangeM,
        z: owner.z + Math.sin(angle) * rangeM,
        rot: angle,
        hp,
        radiusM,
        mps,
        biteDmg: dmg,
        biteMs,
        lifeMs,
      });
    },
  };
};
