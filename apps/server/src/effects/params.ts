import type { Attack, AttackGeometry } from '@sb/shared';
import type { EffectParams } from '../game/types';

/** Read a required number from an attack's `effect.params`. Throws at server start, not mid-round. */
export function need(params: EffectParams, key: string, effectId: string): number {
  const value = params[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`data/attacks.json: effect "${effectId}" needs a numeric param "${key}"`);
  }
  return value;
}

/** The attack's geometry, which must be of the type this effect works on. Throws at server start. */
export function needGeometry<T extends AttackGeometry['type']>(
  attack: Attack,
  type: T,
  effectId: string,
): Extract<AttackGeometry, { type: T }> {
  if (attack.geometry.type !== type) {
    throw new Error(
      `data/attacks.json: ${attack.shape}: effect "${effectId}" needs geometry.type "${type}", not "${attack.geometry.type}"`,
    );
  }
  return attack.geometry as Extract<AttackGeometry, { type: T }>;
}
