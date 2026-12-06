import { CHARACTER_IDS, MODE_IDS, type Character, type CharacterId, type GameData, type ModeId } from '@sb/shared';
import { bugFighter } from './bugs';
import type { BugKind } from './types';
import type { NewFighter } from './world';

/**
 * The playground: a dev-only round for trying out fighters and their attacks (see `Game.playground`).
 * A tester's phone drives it over HTTP (`../playgroundApi.ts`); the WebSocket contract is not involved.
 */

export const PLAYGROUND_DEFAULT_MODE: ModeId = 'deathmatch';
/** Bugs one tap may let in. */
export const PLAYGROUND_BUGS_PER_ACTION = 20;

export type PlaygroundAction =
  /** Open the playground (any other action but `exit` opens it too). */
  | { action: 'enter' }
  /** Play as this fighter, right where you stand. */
  | { action: 'character'; id: CharacterId }
  /** Restart the playground in this mode. */
  | { action: 'mode'; mode: ModeId }
  /** Let `count` bugs walk in (the Bug Swarm ones), in any mode. */
  | { action: 'bugs'; count: number }
  | { action: 'clearBugs' }
  /** Full hp, or back on the field right away when knocked out. */
  | { action: 'heal' }
  /** Switch the boost on / off: with it the fighter draws its boost shape. */
  | { action: 'boost' }
  /** Close the playground: everybody back to the lobby. */
  | { action: 'exit' };

export interface PlaygroundState {
  active: boolean;
  /** Mode of the playground round, while it runs. */
  mode?: ModeId;
  modes: ModeId[];
  characters: CharacterId[];
  /** The asking phone's fighter, once it has one. */
  character?: CharacterId;
  /** The asking phone's boost is on. */
  boost: boolean;
  /** Bugs on the field (the practice dummies are not counted). */
  bugs: number;
  /** Fighters other people in the sandbox play: nobody may take one of these. */
  taken: CharacterId[];
}

/** A request body from a phone. Null = not a playground action. */
export function parsePlaygroundAction(raw: unknown): PlaygroundAction | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { action, id, mode, count } = raw as Record<string, unknown>;
  switch (action) {
    case 'enter':
    case 'clearBugs':
    case 'heal':
    case 'boost':
    case 'exit':
      return { action };
    case 'character':
      return (CHARACTER_IDS as readonly unknown[]).includes(id) ? { action, id: id as CharacterId } : null;
    case 'mode':
      return (MODE_IDS as readonly unknown[]).includes(mode) ? { action, mode: mode as ModeId } : null;
    case 'bugs':
      return typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= PLAYGROUND_BUGS_PER_ACTION
        ? { action, count }
        : null;
    default:
      return null;
  }
}

/** Bug Swarm's own bugs are team 1; in the other modes the playground's bugs get a team of their own. */
const SWARM_TEAM = 1;
const LONE_BUGS_TEAM = 2;

/** Practice dummies: they stand where they are put, never bite, and come back a moment after a knock-out. */
export const PLAYGROUND_DUMMY_SPOTS: readonly { x: number; z: number }[] = [
  { x: -3.5, z: -5 },
  { x: 0, z: -6.5 },
  { x: 3.5, z: -5 },
];
export const PLAYGROUND_DUMMY_HP = 100;
export const PLAYGROUND_DUMMY_BACK_MS = 2000;
const DUMMY_ID = 'pdummy';
const DUMMY_COLOR = '#c9b28a';

export const isPlaygroundDummy = (id: string): boolean => id.startsWith(DUMMY_ID);

/** The dummy of spot `index`: an enemy of everybody that never moves and never hurts. */
export function playgroundDummy(data: GameData, modeId: ModeId, index: number): NewFighter {
  const template = data.characters[data.event.enabledCharacters[0] ?? 'kodee'];
  const character: Character = { ...template, hp: PLAYGROUND_DUMMY_HP, speed: 0, maxLoaded: 0 };
  return {
    id: `${DUMMY_ID}${index + 1}`,
    name: 'Dummy',
    color: DUMMY_COLOR,
    character,
    maxHp: character.hp,
    team: modeId === 'bug_swarm' ? SWARM_TEAM : LONE_BUGS_TEAM,
    npc: { contactDmg: 0, hitMs: 1000 },
  };
}

/** The playground lets in every kind in turn: two ticks, a mosquito, two ticks, a titan. */
const PLAYGROUND_BUG_ORDER: readonly BugKind[] = ['tick', 'tick', 'mosquito', 'tick', 'tick', 'titan'];

/**
 * A Bug Swarm bug as it comes in at the start of a round (`data/modes.json`, `bug_swarm` params), for the
 * playground round of `modeId`. `index` counts the bugs let in so far and picks the kind. Outside Bug Swarm it
 * is everybody's enemy.
 */
export function playgroundBug(data: GameData, modeId: ModeId, id: string, index: number): NewFighter {
  const kind = PLAYGROUND_BUG_ORDER[index % PLAYGROUND_BUG_ORDER.length] ?? 'tick';
  return bugFighter(data, data.modes.bug_swarm, { id, kind, team: modeId === 'bug_swarm' ? SWARM_TEAM : LONE_BUGS_TEAM });
}
