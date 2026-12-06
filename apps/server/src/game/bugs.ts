import type { Character, GameData, Mode } from '@sb/shared';
import { lerp } from './math';
import { BUG_KINDS, type BugKind, type NpcSpec } from './types';
import type { NewFighter } from './world';

/**
 * The three bugs of Bug Swarm and how a wave is put together. Every number is a `bug_swarm` param in
 * `data/modes.json`: `<kind>Hp`, `<kind>Speed`, `<kind>Dmg`, `<kind>HitMs`, `<kind>Scale`, when the kind first
 * shows up (`<kind>FromMs`) and what share of a wave it is (`<kind>Share`, growing by `<kind>SharePerMin` up to
 * `<kind>ShareMax`). Ticks fill whatever the others leave.
 */

const BUG_COLOR = '#7bd88f';
const NAMES: Record<BugKind, string> = { tick: 'Tick', mosquito: 'Mosquito', titan: 'Titan' };

const param = (mode: Mode, key: string, fallback = 0): number => mode.params[key] ?? fallback;

function npcOf(mode: Mode, kind: BugKind, contactDmg: number): NpcSpec {
  const base: NpcSpec = { kind, contactDmg, hitMs: param(mode, `${kind}HitMs`, 1000) };
  if (kind === 'mosquito') {
    return {
      ...base,
      flying: true,
      spit: {
        rangeM: param(mode, 'mosquitoRangeM', 6),
        keepM: param(mode, 'mosquitoKeepM', 3),
        windupMs: param(mode, 'mosquitoWindupMs', 400),
        speedMps: param(mode, 'mosquitoSpitMps', 9),
        radiusM: param(mode, 'mosquitoSpitRadiusM', 0.3),
        reachM: param(mode, 'mosquitoSpitReachM', 10),
      },
    };
  }
  if (kind === 'titan') {
    return {
      ...base,
      charge: {
        triggerM: param(mode, 'titanTriggerM', 5),
        windupMs: param(mode, 'titanWindupMs', 800),
        speedMps: param(mode, 'titanChargeMps', 12),
        distanceM: param(mode, 'titanChargeM', 8),
        restMs: param(mode, 'titanRestMs', 1500),
        againChance: param(mode, 'titanAgainChance', 0),
        againWindupMs: param(mode, 'titanAgainWindupMs', 400),
        knockM: param(mode, 'titanKnockM', 0),
      },
    };
  }
  return base;
}

export interface BugOptions {
  id: string;
  kind: BugKind;
  team: number;
  /** Minutes of the round played: bugs that come later are tougher (`bugHpPerMin`, `bugDmgPerMin`, compound). */
  minutes?: number;
  /** Null = exactly the kind's own speed (no `bugSpeedVarMin`..`bugSpeedVarMax` spread). */
  rng?: (() => number) | null;
}

/** One bug, ready for `world.addFighter`. `mode` = the Bug Swarm mode whose params it is built from. */
export function bugFighter(data: GameData, mode: Mode, { id, kind, team, minutes = 0, rng = null }: BugOptions): NewFighter {
  const template = data.characters[data.event.enabledCharacters[0] ?? 'kodee'];
  let speed = param(mode, `${kind}Speed`, 1);
  if (rng) {
    // No two bugs move alike: each is `bugSpeedVarMin`..`bugSpeedVarMax` faster or slower than its kind.
    const varMin = param(mode, 'bugSpeedVarMin');
    const varMax = Math.max(varMin, param(mode, 'bugSpeedVarMax'));
    speed *= 1 + (rng() < 0.5 ? -1 : 1) * lerp(varMin, varMax, rng());
  }
  // A bug is a fighter with no drawn attacks: only hp and speed matter.
  const character: Character = { ...template, hp: param(mode, `${kind}Hp`, 1), speed, maxLoaded: 0 };
  return {
    id,
    name: NAMES[kind],
    color: BUG_COLOR,
    character,
    maxHp: Math.max(1, Math.round(character.hp * (1 + param(mode, 'bugHpPerMin')) ** minutes)),
    scale: param(mode, `${kind}Scale`, 1),
    team,
    npc: npcOf(mode, kind, param(mode, `${kind}Dmg`) * (1 + param(mode, 'bugDmgPerMin')) ** minutes),
  };
}

/**
 * Which bugs make up a wave of `size`, `elapsedMs` into the round. A kind is in from its `<kind>FromMs` on, as
 * `<kind>Share` of the wave, plus `<kind>SharePerMin` for every minute since, at most `<kind>ShareMax`. A
 * fraction of a bug is a chance of one, so the first mosquitoes and titans come one at a time. Ticks are the
 * rest. The rare kinds are first in the list: when the field is nearly full, they are the ones that still fit.
 */
export function waveKinds(mode: Mode, size: number, elapsedMs: number, rng: () => number): BugKind[] {
  const out: BugKind[] = [];
  for (const kind of BUG_KINDS) {
    if (kind === 'tick') continue;
    const from = param(mode, `${kind}FromMs`, Infinity);
    if (elapsedMs < from) continue;
    const minutes = (elapsedMs - from) / 60000;
    const share = Math.min(param(mode, `${kind}ShareMax`, 1), param(mode, `${kind}Share`) + param(mode, `${kind}SharePerMin`) * minutes);
    const count = Math.min(size - out.length, Math.floor(size * share + rng()));
    for (let i = 0; i < count; i += 1) out.push(kind);
  }
  out.reverse(); // titans (the rarest) first
  while (out.length < size) out.push('tick');
  return out;
}

/** How many bugs may be on the field at once: `maxBugs`, plus `maxBugsPerMin` a minute, never above `maxBugsCap`. */
export function bugLimit(mode: Mode, elapsedMs: number): number {
  const start = param(mode, 'maxBugs', Infinity);
  const grown = start + param(mode, 'maxBugsPerMin') * (elapsedMs / 60000);
  return Math.floor(Math.min(grown, param(mode, 'maxBugsCap', Math.max(start, grown))));
}
