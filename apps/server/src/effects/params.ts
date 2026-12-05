import type { EffectParams } from '../game/types';

/** Read a required number from an attack's `effect.params`. Throws at server start, not mid-round. */
export function need(params: EffectParams, key: string, effectId: string): number {
  const value = params[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`data/attacks.json: effect "${effectId}" needs a numeric param "${key}"`);
  }
  return value;
}
