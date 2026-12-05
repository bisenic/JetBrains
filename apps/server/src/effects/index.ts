import type { Attack } from '@sb/shared';
import type { EffectFactory, EffectHooks } from '../game/types';
import { blindCone } from './blind_cone';
import { boomerang } from './boomerang';
import { boomerangShield } from './boomerang_shield';
import { chain } from './chain';
import { heal } from './heal';
import { homingPoison } from './homing_poison';
import { hook } from './hook';
import { knockback } from './knockback';
import { miniGopher } from './mini_gopher';
import { reflect } from './reflect';
import { shotgun } from './shotgun';
import { steal } from './steal';
import { trap } from './trap';
import { wall } from './wall';

/** Effect id (data/attacks.json `effect.id`) -> factory. */
const registry = new Map<string, EffectFactory>([
  ['boomerang', boomerang],
  ['knockback', knockback],
  ['homing_poison', homingPoison],
  ['steal', steal],
  ['boomerang_shield', boomerangShield],
  ['hook', hook],
  ['mini_gopher', miniGopher],
  ['reflect', reflect],
  ['trap', trap],
  ['chain', chain],
  ['shotgun', shotgun],
  ['wall', wall],
  ['blind_cone', blindCone],
  ['heal', heal],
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
