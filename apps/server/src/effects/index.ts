import type { Attack } from '@sb/shared';
import type { EffectFactory, EffectHooks } from '../game/types';
import { boomerang } from './boomerang';
import { homingPoison } from './homing_poison';
import { knockback } from './knockback';
import { steal } from './steal';

/** Effect id (data/attacks.json `effect.id`) -> factory. T6 registers the rest here. */
const registry = new Map<string, EffectFactory>([
  ['boomerang', boomerang],
  ['knockback', knockback],
  ['homing_poison', homingPoison],
  ['steal', steal],
]);

export function registerEffect(id: string, factory: EffectFactory): void {
  registry.set(id, factory);
}

export function hasEffect(id: string): boolean {
  return registry.has(id);
}

const PLAIN: EffectHooks = {};

/**
 * Hooks for every attack, built once at start so a missing param fails loudly then.
 * An effect id nobody registered yet behaves as a plain projectile: damage, no bonus.
 */
export function buildEffects(attacks: Readonly<Record<string, Attack>>): Map<string, EffectHooks> {
  const hooks = new Map<string, EffectHooks>();
  for (const attack of Object.values(attacks)) {
    const factory = registry.get(attack.effect.id);
    hooks.set(attack.shape, factory ? factory(attack.effect.params) : PLAIN);
  }
  return hooks;
}
