import { describe, expect, it } from 'vitest';
import type { CharacterId, Mode, ModeId } from '@sb/shared';
import { mulberry32 } from './math';
import { createMode } from './modes';
import { GLYPH, LANE_Z, STEP_MS, data, geometryOf, makeWorld, place, run, tap } from './testkit';
import type { World } from './world';

const CHARACTERS: CharacterId[] = ['kodee', 'leo', 'idea', 'ferris'];

function rulesFor(id: ModeId, params: Mode['params'] = {}) {
  const mode: Mode = { ...data.modes[id], params: { ...data.modes[id].params, ...params } };
  return { mode, rules: createMode({ data, mode, rng: mulberry32(7) }) };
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
    const foe = place(world, 'foe', 'idea', 0);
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
      // The snapshot carries the size only when it is not 1.
      expect(world.snapshot(0).players.find((p) => p.id === 'b')?.scale).toBe(scale === 1 ? undefined : scale);
      world.load('a', GLYPH, 'shr', 90, false);
      world.fireDown('a');
      world.aim('a', 0);
      world.fireUp('a', 0);
      run(world, 600);
      expect(target.hp < target.maxHp).toBe(hit);
    }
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
    const { rules, mode } = rulesFor('bug_swarm', { bugsFirstWave: 1, bugsPerWave: 0, tickSpeed: 0.0001 });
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
    const { rules, mode } = rulesFor('bug_swarm', { bugsFirstWave: 1, bugsPerWave: 0, tickDmg: 0, mosquitoFromMs: 1e9, titanFromMs: 1e9 });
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
    const { rules } = rulesFor('bug_swarm', { bugsFirstWave: 5, bugsPerWave: 5, waveIntervalMs: 1000, maxBugs: 8, maxBugsPerMin: 0, tickDmg: 0 });
    enter(world, rules, 'a', 0);
    rules.start?.(world);
    runMode(world, rules, 6000);
    expect(world.npcs()).toHaveLength(8);
  });
});
