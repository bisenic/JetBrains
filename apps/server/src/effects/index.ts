import type { Attack } from '@sb/shared';
import type { EffectFactory, EffectHooks } from '../game/types';
import { boomerang } from './boomerang';
import { boomerangShield } from './boomerang_shield';
import { chain } from './chain';
import { explode } from './explode';
import { heal } from './heal';
import { knockback } from './knockback';
import { poison } from './poison';
import { quake } from './quake';
import { reflect } from './reflect';
import { slash } from './slash';
import { steal } from './steal';
import { summon } from './summon';
import { trap } from './trap';
import { wall } from './wall';
import { whirlwind } from './whirlwind';

const PLAIN: EffectHooks = {};

/** Effect id (data/attacks.json `effect.id`) -> factory. */
const registry = new Map<string, EffectFactory>([
  ['none', () => PLAIN], // the geometry says it all (Gopher's homing `go`, Idea's laser `||`)
  ['boomerang', boomerang],
  ['knockback', knockback],
  ['poison', poison],
  ['steal', steal],
  ['explode', explode],
  ['boomerang_shield', boomerangShield],
  ['reflect', reflect],
  ['trap', trap],
  ['summon', summon],
  ['chain', chain],
  ['quake', quake],
  ['wall', wall],
  ['slash', slash],
  ['whirlwind', whirlwind],
  ['heal', heal],
]);

/**
 * Hooks for every attack, built once at start so a missing param fails loudly then.
 * An effect id nobody registered yet behaves as a plain projectile: damage, no bonus.
 */
export function buildEffects(attacks: Readonly<Record<string, Attack>>): Map<string, EffectHooks> {
  const hooks = new Map<string, EffectHooks>();
  for (const attack of Object.values(attacks)) {
    const factory = registry.get(attack.effect.id);
    hooks.set(attack.shape, factory ? factory(attack.effect.params, attack) : PLAIN);
  }
  return hooks;
}
