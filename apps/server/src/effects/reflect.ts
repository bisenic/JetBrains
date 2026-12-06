import type { EffectFactory } from '../game/types';
import { need } from './params';

/** Rusty's `?` try operator: for `durationMs`, the next projectile that hits Rusty flies back at its owner. */
export const reflect: EffectFactory = (params) => {
  const durationMs = need(params, 'durationMs', 'reflect');
  return {
    onFire(ctx, { owner }) {
      ctx.reflect(owner, durationMs);
    },
  };
};
