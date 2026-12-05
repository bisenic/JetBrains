import type { Character, GameData, Mode, ModeId, RankingEntry, TeamResult } from '@sb/shared';
import { TEAM_COLORS } from './colors';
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
  /** Member id of last round's winner (Production Bug makes them the Bug). */
  championId?: string;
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
  /** Who becomes (or stays) the champion. */
  winnerId?: string;
  /** Production Bug only: the Bug survived the round. */
  bugWon?: boolean;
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

function points(mode: Mode): [number, number] {
  return [param(mode, 'koPoints'), param(mode, 'dmgPoints')];
}

/** Sum the players of each team and sort the teams: most KOs, then score. `first` forces a winner. */
function teamTable(ranking: RankingEntry[], teams: number[], first?: number): TeamResult[] {
  return teams
    .map((team) => {
      const members = ranking.filter((entry) => entry.team === team);
      return {
        team,
        kos: members.reduce((sum, entry) => sum + entry.kos, 0),
        score: members.reduce((sum, entry) => sum + entry.score, 0),
      };
    })
    .sort((a, b) => Number(b.team === first) - Number(a.team === first) || b.kos - a.kos || b.score - a.score);
}

/** Players of the better team first, each team's own order kept (already most KOs first). */
function byTeam(ranking: RankingEntry[], teams: TeamResult[]): RankingEntry[] {
  const place = (entry: RankingEntry): number => teams.findIndex((row) => row.team === entry.team);
  return [...ranking].sort((a, b) => place(a) - place(b));
}

// --- Deathmatch: free for all, most KOs wins ---------------------------------

function deathmatch({ mode }: ModeContext): ModeRules {
  return {
    enter: () => ({}),
    result(world) {
      const ranking = world.ranking(...points(mode));
      return { ranking, winnerId: ranking[0]?.id };
    },
  };
}

// --- Merge Conflict: two teams, friendly fire off ------------------------------

function mergeConflict({ mode }: ModeContext): ModeRules {
  return {
    enter(world) {
      // The smaller team; team 0 on a tie. So the first players alternate and a late joiner evens things out.
      let zero = 0;
      let one = 0;
      for (const fighter of world.players()) {
        if (fighter.team === 0) zero += 1;
        else if (fighter.team === 1) one += 1;
      }
      const team = one < zero ? 1 : 0;
      return { team, color: TEAM_COLORS[team] };
    },
    result(world) {
      const teams = teamTable(world.ranking(...points(mode)), [0, 1]);
      const ranking = byTeam(world.ranking(...points(mode)), teams);
      return { ranking, teams, winnerId: ranking[0]?.id };
    },
  };
}

// --- Production Bug: last winner is a big Bug, everyone else hunts it -------------

const HUNTERS = 0;
const BUG = 1;

function productionBug({ mode, championId }: ModeContext): ModeRules {
  const lives = Math.max(1, param(mode, 'bugLives', 1));
  const bug = (world: World) => (championId ? world.fighter(championId) : undefined);
  return {
    enter(_world, entrant) {
      if (entrant.id !== championId) return { team: HUNTERS };
      return {
        team: BUG,
        scale: param(mode, 'bugScale', 1),
        maxHp: Math.round(entrant.character.hp * (1 + param(mode, 'bugHpBonus'))),
      };
    },
    // The hunters win the moment the Bug is out of lives (or walked away from the booth).
    finished: (world) => (bug(world)?.deaths ?? lives) >= lives,
    result(world) {
      const theBug = bug(world);
      const bugWon = theBug !== undefined && theBug.deaths < lives;
      const all = world.ranking(...points(mode));
      const teams = teamTable(all, [HUNTERS, BUG], bugWon ? BUG : HUNTERS);
      const ranking = byTeam(all, teams);
      return { ranking, teams, bugWon, winnerId: ranking[0]?.id };
    },
  };
}

// --- Bug Swarm: co-op against waves of server-driven bugs -------------------------

const PLAYERS = 0;
const SWARM = 1;
const BUG_COLOR = '#7bd88f';

function bugSwarm({ data, mode }: ModeContext): ModeRules {
  const template = data.characters[data.event.enabledCharacters[0] ?? 'kodee'];
  // A bug is a fighter with no attacks: only hp and speed matter.
  const bugCharacter: Character = { ...template, hp: param(mode, 'bugHp', 1), speed: param(mode, 'bugSpeed', 1), maxLoaded: 0 };
  const interval = Math.max(1000, param(mode, 'waveIntervalMs', 10000));
  let wave = 0;
  let nextWaveAt = 0;
  let nextBug = 1;

  return {
    enter: () => ({ team: PLAYERS }),
    start(world) {
      world.hasNpcs = true;
      nextWaveAt = world.now; // the first wave walks in right away
    },
    step(world) {
      if (world.now < nextWaveAt) return;
      nextWaveAt += interval;
      const size = param(mode, 'bugsFirstWave', 1) + wave * param(mode, 'bugsPerWave');
      wave += 1;
      const room = param(mode, 'maxBugs', size) - world.npcs().length;
      for (let i = 0; i < Math.min(size, room); i += 1) {
        world.addFighter({
          id: `bug${nextBug++}`,
          name: 'Bug',
          color: BUG_COLOR,
          character: bugCharacter,
          team: SWARM,
          npc: { contactDmg: param(mode, 'bugDmg'), hitMs: param(mode, 'bugHitMs', 1000) },
        });
      }
    },
    result(world) {
      const ranking = world.ranking(...points(mode));
      return { ranking, teams: teamTable(ranking, [PLAYERS]), winnerId: ranking[0]?.id };
    },
  };
}

const MODES: Record<ModeId, (context: ModeContext) => ModeRules> = {
  deathmatch,
  merge_conflict: mergeConflict,
  production_bug: productionBug,
  bug_swarm: bugSwarm,
};

export function createMode(context: ModeContext): ModeRules {
  return MODES[context.mode.id](context);
}
