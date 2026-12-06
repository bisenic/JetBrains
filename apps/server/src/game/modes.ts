import type { Character, GameData, Mode, ModeId, RankingEntry, TeamResult } from '@sb/shared';
import { bugFighter, bugLimit, waveKinds } from './bugs';
import type { NewFighter, World } from './world';

/**
 * Game modes (GAME_DESIGN §10). A mode never simulates anything itself: it decides how a player enters the
 * round (team, size, hp, colour), may add server-driven enemies, says when the round is over early, and
 * turns the world's counters into a result. All numbers come from `data/modes.json` params.
 */

export interface ModeContext {
  data: GameData;
  mode: Mode;
  rng: () => number;
}

export interface Entrant {
  id: string;
  color: string;
  character: Character;
}

export interface RoundResult {
  /** Winners first. */
  ranking: RankingEntry[];
  /** Team modes only, the winning team first. */
  teams?: TeamResult[];
}

export interface ModeRules {
  /** Team, size, hp and colour for a player entering the round (also late joiners). */
  enter(world: World, entrant: Entrant): Partial<Pick<NewFighter, 'team' | 'scale' | 'maxHp' | 'color'>>;
  /** Called once when the round starts, after the first fighters are in. */
  start?(world: World): void;
  /** Called every simulation tick, before `world.step`. */
  step?(world: World): void;
  /** True = end the round now, before the timer. */
  finished?(world: World): boolean;
  result(world: World): RoundResult;
}

const param = (mode: Mode, key: string, fallback = 0): number => mode.params[key] ?? fallback;

/** A mode with `"endless": 1` has no round timer: the round runs until the mode says it is `finished`. */
export const isEndless = (mode: Mode): boolean => param(mode, 'endless') > 0;

function points(mode: Mode): [number, number] {
  return [param(mode, 'koPoints'), param(mode, 'dmgPoints')];
}

/** Sum the players of each team and sort the teams: most KOs, then score. */
function teamTable(ranking: RankingEntry[], teams: number[]): TeamResult[] {
  return teams
    .map((team) => {
      const members = ranking.filter((entry) => entry.team === team);
      return {
        team,
        kos: members.reduce((sum, entry) => sum + entry.kos, 0),
        score: members.reduce((sum, entry) => sum + entry.score, 0),
      };
    })
    .sort((a, b) => b.kos - a.kos || b.score - a.score);
}

// --- Deathmatch: free for all, most KOs wins ---------------------------------

function deathmatch({ mode }: ModeContext): ModeRules {
  return {
    enter: () => ({}),
    result(world) {
      return { ranking: world.ranking(...points(mode)) };
    },
  };
}

// --- Bug Swarm: co-op against waves of server-driven bugs -------------------------

const PLAYERS = 0;
const SWARM = 1;

function bugSwarm({ data, mode, rng }: ModeContext): ModeRules {
  const firstWave = Math.max(1, param(mode, 'bugsFirstWave', 1));
  let startedAt = 0;
  const interval = Math.max(1000, param(mode, 'waveIntervalMs', 10000));
  let wave = 0;
  let nextWaveAt = 0;
  let nextBug = 1;
  const respawnMs = param(mode, 'respawnMs'); // 0 = the event's respawn time

  return {
    enter: () => ({ team: PLAYERS }),
    start(world) {
      world.hasNpcs = true;
      if (respawnMs > 0) world.respawnMs = respawnMs;
      startedAt = nextWaveAt = world.now; // the first wave walks in right away
    },
    step(world) {
      const elapsed = world.now - startedAt;
      const minutes = elapsed / 60000;
      // A KO costs more the longer the round runs: the wait grows by `respawnPerMin` at every full minute.
      if (respawnMs > 0) world.respawnMs = respawnMs * (1 + param(mode, 'respawnPerMin')) ** Math.floor(minutes);
      if (world.now < nextWaveAt) return;
      nextWaveAt += interval;
      const size = firstWave + wave * param(mode, 'bugsPerWave');
      wave += 1;
      world.spawnScale = size / firstWave; // more bugs = more kills for the next item
      // Only ticks at first, then the odd mosquito, then the odd titan, and more of both as the round goes on.
      const kinds = waveKinds(mode, size, elapsed, rng);
      const room = bugLimit(mode, elapsed) - world.npcs().length;
      for (const kind of kinds.slice(0, Math.max(0, room))) {
        // Bugs get tougher with the round clock (`bugHpPerMin`, `bugDmgPerMin`), and no two move alike.
        world.addFighter(bugFighter(data, mode, { id: `bug${nextBug++}`, kind, team: SWARM, minutes, rng }));
      }
    },
    // The swarm wins when nobody is left standing: everyone is knocked out at the same moment.
    finished: (world) => world.players().length > 0 && world.players().every((fighter) => !fighter.alive),
    result(world) {
      const ranking = world.ranking(...points(mode));
      return { ranking, teams: teamTable(ranking, [PLAYERS]) };
    },
  };
}

const MODES: Record<ModeId, (context: ModeContext) => ModeRules> = {
  deathmatch,
  bug_swarm: bugSwarm,
};

export function createMode(context: ModeContext): ModeRules {
  return MODES[context.mode.id](context);
}
