import { describe, expect, it } from 'vitest';
import type { CharacterId, Mode, ModeId } from '@sb/shared';
import { TEAM_COLORS } from './colors';
import { mulberry32 } from './math';
import { createMode } from './modes';
import { GLYPH, LANE_Z, STEP_MS, data, geometryOf, makeWorld, place, run, tap } from './testkit';
import type { World } from './world';

const CHARACTERS: CharacterId[] = ['kodee', 'leo', 'py', 'ferris'];

function rulesFor(id: ModeId, championId?: string, params: Mode['params'] = {}) {
  const mode: Mode = { ...data.modes[id], params: { ...data.modes[id].params, ...params } };
  return { mode, rules: createMode({ data, mode, rng: mulberry32(7), championId }) };
}

/** Enter the round the way the game does: the mode decides team, size, hp and colour. */
function enter(world: World, rules: ReturnType<typeof rulesFor>['rules'], id: string, index = 0) {
  const character = data.characters[CHARACTERS[index % CHARACTERS.length] as CharacterId];
  const fighter = world.addFighter({
    id,
    name: id,
    color: '#ffffff',
    character,
    ...rules.enter(world, { id, color: '#ffffff', character }),
  });
  fighter.shieldUntil = 0;
  return fighter;
}

function runMode(world: World, rules: ReturnType<typeof rulesFor>['rules'], ms: number): void {
  for (let elapsed = 0; elapsed < ms; elapsed += STEP_MS) {
    rules.step?.(world);
    world.step(STEP_MS);
  }
}

describe('teams in the world', () => {
  it('a shot passes through a teammate and hits the other team', () => {
    const { world } = makeWorld();
    const shooter = place(world, 'a', 'leo', -4);
    const mate = place(world, 'mate', 'kodee', -2);
    const foe = place(world, 'foe', 'py', 0);
    shooter.team = mate.team = 0;
    foe.team = 1;
    world.load('a', GLYPH, 'shr', 90, false);
    tap(world, 'a');
    run(world, 1500);
    expect(mate.hp).toBe(mate.maxHp);
    expect(foe.hp).toBeLessThan(foe.maxHp);
    expect(world.enemiesOf('a').map((f) => f.id)).toEqual(['foe']);
  });

  it('a body twice the size is hit by a shot that misses a normal one', () => {
    const offset = data.event.arena.playerRadiusM * 1.6; // outside a normal body, inside a double one
    for (const [scale, hit] of [[1, false], [2, true]] as const) {
      const { world } = makeWorld();
      place(world, 'a', 'leo', -4);
      const target = place(world, 'b', 'kodee', 0, LANE_Z + offset + geometryOf('shr', 'projectile').radiusM);
      target.scale = scale;
      world.load('a', GLYPH, 'shr', 90, false);
      world.fireDown('a');
      world.aim('a', 0);
      world.fireUp('a', 0);
      run(world, 600);
      expect(target.hp < target.maxHp).toBe(hit);
    }
  });
});

describe('Merge Conflict', () => {
  it('puts players on the smaller team, in team colours', () => {
    const { world } = makeWorld();
    const { rules } = rulesFor('merge_conflict');
    const teams = ['a', 'b', 'c', 'd', 'e'].map((id, i) => enter(world, rules, id, i).team);
    expect(teams).toEqual([0, 1, 0, 1, 0]);
    expect(world.fighter('a')?.color).toBe(TEAM_COLORS[0]);
    expect(world.fighter('b')?.color).toBe(TEAM_COLORS[1]);
  });

  it('the team with the most KOs wins and its players are ranked first', () => {
    const { world } = makeWorld();
    const { rules } = rulesFor('merge_conflict');
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id, i) => enter(world, rules, id, i));
    if (!a || !b || !c || !d) throw new Error('fighters');
    a.kos = 1; // team 0: 1 KO
    b.kos = 2; // team 1: 5 KOs
    d.kos = 3;
    const result = rules.result(world);
    expect(result.teams?.map((t) => [t.team, t.kos])).toEqual([[1, 5], [0, 1]]);
    expect(result.ranking.map((e) => e.id)).toEqual(['d', 'b', 'a', 'c']);
    expect(result.ranking[0]?.team).toBe(1);
    expect(result.winnerId).toBe('d');
  });
});

describe('Production Bug', () => {
  const lives = data.modes.production_bug.params.bugLives ?? 0;

  it('makes the champion big and tough and everyone else one team', () => {
    const { world } = makeWorld();
    const { rules, mode } = rulesFor('production_bug', 'champ');
    const bug = enter(world, rules, 'champ', 0);
    const h1 = enter(world, rules, 'h1', 1);
    const h2 = enter(world, rules, 'h2', 2);
    expect(bug.scale).toBe(mode.params.bugScale);
    expect(bug.maxHp).toBe(Math.round(bug.character.hp * (1 + (mode.params.bugHpBonus ?? 0))));
    expect(bug.hp).toBe(bug.maxHp);
    expect(h1.team).toBe(h2.team);
    expect(bug.team).not.toBe(h1.team);
    expect(world.enemiesOf('h1').map((f) => f.id)).toEqual(['champ']);
    expect(world.snapshot(0).players.find((p) => p.id === 'champ')?.scale).toBe(mode.params.bugScale);
    expect(world.snapshot(0).players.find((p) => p.id === 'h1')?.scale).toBeUndefined();
  });

  it('ends early and the hunters win when the Bug is out of lives', () => {
    const { world } = makeWorld();
    const { rules } = rulesFor('production_bug', 'champ');
    const bug = enter(world, rules, 'champ', 0);
    enter(world, rules, 'h1', 1);
    expect(lives).toBeGreaterThan(0);
    expect(rules.finished?.(world)).toBe(false);
    bug.deaths = lives - 1;
    expect(rules.finished?.(world)).toBe(false);
    expect(rules.result(world).bugWon).toBe(true);
    bug.deaths = lives;
    expect(rules.finished?.(world)).toBe(true);
    const result = rules.result(world);
    expect(result.bugWon).toBe(false);
    expect(result.ranking[0]?.id).toBe('h1');
    expect(result.teams?.[0]?.team).toBe(world.fighter('h1')?.team);
  });

  it('the hunters win if the Bug left the booth', () => {
    const { world } = makeWorld();
    const { rules } = rulesFor('production_bug', 'champ');
    enter(world, rules, 'h1', 1);
    expect(rules.finished?.(world)).toBe(true);
    expect(rules.result(world).bugWon).toBe(false);
  });
});

describe('Bug Swarm', () => {
  it('sends waves of bugs that walk at the players and bite', () => {
    const { world } = makeWorld();
    const { rules, mode } = rulesFor('bug_swarm');
    const player = enter(world, rules, 'a', 0);
    rules.start?.(world);
    runMode(world, rules, STEP_MS);
    expect(world.npcs()).toHaveLength(mode.params.bugsFirstWave ?? 0);
    const snapshot = world.snapshot(0);
    expect(snapshot.players.map((p) => p.id)).toEqual(['a']);
    expect(snapshot.enemies).toHaveLength(mode.params.bugsFirstWave ?? 0);

    const before = Math.min(...world.npcs().map((bug) => Math.hypot(bug.x - player.x, bug.z - player.z)));
    runMode(world, rules, 2000);
    const after = Math.min(...world.npcs().map((bug) => Math.hypot(bug.x - player.x, bug.z - player.z)));
    expect(after).toBeLessThan(before);

    runMode(world, rules, 10_000); // a second wave is in and the first has arrived
    expect(player.hp < player.maxHp || player.deaths > 0).toBe(true);
    expect(world.npcs().length).toBeGreaterThan(mode.params.bugsFirstWave ?? 0);
  });

  it('a squashed bug is a KO for the player and disappears', () => {
    const { world } = makeWorld();
    const { rules, mode } = rulesFor('bug_swarm', undefined, { bugsFirstWave: 1, bugsPerWave: 0, bugSpeed: 0.0001 });
    const player = enter(world, rules, 'a', 1); // leo
    player.x = -4;
    player.z = LANE_Z;
    player.rot = 0;
    rules.start?.(world);
    runMode(world, rules, STEP_MS);
    const bug = world.npcs()[0];
    if (!bug) throw new Error('no bug');
    bug.x = 0;
    bug.z = LANE_Z;
    for (let shot = 0; shot < 40 && world.npcs().length > 0; shot += 1) {
      if (player.loaded.length === 0) world.load('a', GLYPH, 'shr', 100, false);
      tap(world, 'a');
      run(world, 300);
    }
    expect(world.npcs()).toHaveLength(0);
    expect(player.kos).toBe(1);
    const result = rules.result(world);
    expect(result.ranking.map((e) => e.id)).toEqual(['a']);
    expect(result.teams?.[0]?.score).toBe(mode.params.koPoints);
  });

  it('a knocked-out player waits respawnMs, and 15% longer for every full minute played', () => {
    const { world } = makeWorld();
    const { rules, mode } = rulesFor('bug_swarm', undefined, { bugsFirstWave: 1, bugsPerWave: 0, bugDmg: 0 });
    const { respawnMs = 0, respawnPerMin = 0 } = mode.params;
    expect(respawnMs).toBe(15000);
    expect(respawnPerMin).toBe(0.15);
    const a = enter(world, rules, 'a', 0);
    const b = enter(world, rules, 'b', 1);
    rules.start?.(world);
    expect(rules.finished?.(world)).toBe(false);

    world.damage(a, 99999, 'nobody');
    expect(a.respawnAt - world.now).toBe(respawnMs);
    expect(rules.finished?.(world)).toBe(false); // b still stands
    runMode(world, rules, respawnMs - STEP_MS * 2);
    expect(a.alive).toBe(false);
    runMode(world, rules, STEP_MS * 4);
    expect(a.alive).toBe(true);

    runMode(world, rules, 2 * 60000 + 1000 - respawnMs); // a little past the second full minute
    a.shieldUntil = 0;
    world.damage(a, 99999, 'nobody');
    expect(a.respawnAt - world.now).toBeCloseTo(respawnMs * (1 + respawnPerMin) ** 2);
    world.damage(b, 99999, 'nobody');
    expect(rules.finished?.(world)).toBe(true); // nobody left standing
  });

  it('never has more than maxBugs alive', () => {
    const { world } = makeWorld();
    const { rules } = rulesFor('bug_swarm', undefined, { bugsFirstWave: 5, bugsPerWave: 5, waveIntervalMs: 1000, maxBugs: 8, bugDmg: 0 });
    enter(world, rules, 'a', 0);
    rules.start?.(world);
    runMode(world, rules, 6000);
    expect(world.npcs()).toHaveLength(8);
  });
});
