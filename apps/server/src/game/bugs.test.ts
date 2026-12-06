import { describe, expect, it } from 'vitest';
import type { Mode } from '@sb/shared';
import { bugFighter, bugLimit, waveKinds } from './bugs';
import { mulberry32 } from './math';
import { LANE_Z, STEP_MS, data, makeWorld, place, run } from './testkit';
import type { BugKind, Fighter } from './types';
import type { World } from './world';

const SWARM = 1;
const swarm: Mode = data.modes.bug_swarm;
const p = swarm.params;

function withParams(params: Mode['params']): Mode {
  return { ...swarm, params: { ...p, ...params } };
}

/** A bug of `kind` on the test lane, exactly as the mode makes it (no speed spread). */
function bug(world: World, kind: BugKind, x: number, mode: Mode = swarm, z = LANE_Z): Fighter {
  world.hasNpcs = true; // as the mode does: the snapshots carry `enemies`
  const fighter = world.addFighter(bugFighter(data, mode, { id: `${kind}${world.fighters.size}`, kind, team: SWARM }));
  fighter.x = x;
  fighter.z = z;
  return fighter;
}

/** A player on the players' team, standing still on the test lane. */
function player(world: World, id: string, x: number, z = LANE_Z): Fighter {
  const fighter = place(world, id, 'kodee', x, z);
  fighter.team = 0;
  return fighter;
}

const enemyOf = (world: World, id: string) => world.snapshot(0).enemies?.find((enemy) => enemy.id === id);

describe('waves', () => {
  it('are only ticks for the first 30 s, then the odd mosquito, then the odd titan', () => {
    const rng = mulberry32(3);
    expect(p.mosquitoFromMs).toBe(30000);
    expect(p.titanFromMs).toBeGreaterThan(p.mosquitoFromMs ?? 0);
    for (let ms = 0; ms < 30000; ms += 3000) expect(new Set(waveKinds(swarm, 12, ms, rng))).toEqual(new Set(['tick']));

    const early = waveKinds(swarm, 10, 36000, rng);
    expect(early).toHaveLength(10);
    expect(early.filter((kind) => kind === 'mosquito').length).toBeGreaterThanOrEqual(1);
    expect(early.filter((kind) => kind === 'mosquito').length).toBeLessThanOrEqual(2);
    expect(early).not.toContain('titan');

    const later = waveKinds(swarm, 18, (p.titanFromMs ?? 0) + 9000, rng);
    expect(later.filter((kind) => kind === 'titan').length).toBeGreaterThanOrEqual(1);
    expect(later.filter((kind) => kind === 'titan').length).toBeLessThanOrEqual(2);
    expect(later[0]).toBe('titan'); // the rare ones first: they still fit when the field is nearly full
  });

  it('carry more mosquitoes and titans as the round goes on, up to their largest share', () => {
    const count = (ms: number, kind: BugKind) => {
      const rng = mulberry32(11);
      let total = 0;
      for (let i = 0; i < 200; i += 1) total += waveKinds(swarm, 20, ms, rng).filter((k) => k === kind).length;
      return total / 200;
    };
    expect(count(120000, 'mosquito')).toBeGreaterThan(count(40000, 'mosquito'));
    expect(count(300000, 'titan')).toBeGreaterThan(count(90000, 'titan'));
    expect(count(3600000, 'mosquito')).toBeCloseTo(20 * (p.mosquitoShareMax ?? 0), 0);
    expect(count(3600000, 'titan')).toBeCloseTo(20 * (p.titanShareMax ?? 0), 0);
  });

  it('let more bugs on the field as the round goes on, up to the cap', () => {
    expect(bugLimit(swarm, 0)).toBe(p.maxBugs);
    expect(bugLimit(swarm, 120000)).toBe((p.maxBugs ?? 0) + 2 * (p.maxBugsPerMin ?? 0));
    expect(bugLimit(swarm, 3600000)).toBe(p.maxBugsCap);
  });

  it('bugs that come later have more HP and hit harder, whatever their kind', () => {
    for (const kind of ['tick', 'mosquito', 'titan'] as const) {
      const fresh = bugFighter(data, swarm, { id: 'a', kind, team: SWARM });
      const late = bugFighter(data, swarm, { id: 'b', kind, team: SWARM, minutes: 3 });
      expect(fresh.maxHp).toBe(p[`${kind}Hp`]);
      expect(late.maxHp).toBe(Math.round((p[`${kind}Hp`] ?? 0) * (1 + (p.bugHpPerMin ?? 0)) ** 3));
      expect(late.npc?.contactDmg).toBeCloseTo((p[`${kind}Dmg`] ?? 0) * (1 + (p.bugDmgPerMin ?? 0)) ** 3);
      expect(fresh.npc?.kind).toBe(kind);
    }
  });
});

describe('tick', () => {
  it('walks up and bites, and the screen is told about the bite', () => {
    const { world } = makeWorld();
    const target = player(world, 'a', 0);
    const tick = bug(world, 'tick', 4);
    expect(enemyOf(world, tick.id)).toMatchObject({ kind: 'tick' });
    let bitten = false;
    for (let ms = 0; ms < 4000 && !bitten; ms += STEP_MS) {
      world.step(STEP_MS);
      bitten = target.hp < target.maxHp;
    }
    expect(bitten).toBe(true);
    expect(target.maxHp - target.hp).toBeCloseTo(p.tickDmg ?? 0);
    expect(enemyOf(world, tick.id)?.act).toBe('attack');
    run(world, 500);
    expect(enemyOf(world, tick.id)?.act).toBeUndefined();
  });

  it('does not stand on top of another tick', () => {
    const { world } = makeWorld();
    player(world, 'a', 0);
    const one = bug(world, 'tick', 5);
    const two = bug(world, 'tick', 5);
    two.z += 0.01;
    run(world, 600);
    expect(Math.hypot(one.x - two.x, one.z - two.z)).toBeGreaterThan(world.radiusOf(one));
  });
});

describe('mosquito', () => {
  it('flies to spitting range, stops short of its target and spits at it', () => {
    const { world, fx } = makeWorld();
    const target = player(world, 'a', -6);
    const mosquito = bug(world, 'mosquito', 8);
    expect(mosquito.npc?.flying).toBe(true);
    let sawWindup = false;
    let sawSpit = false;
    for (let ms = 0; ms < 8000 && target.hp === target.maxHp; ms += STEP_MS) {
      world.step(STEP_MS);
      sawWindup ||= enemyOf(world, mosquito.id)?.act === 'windup';
      sawSpit ||= world.snapshot(0).projectiles.some((shot) => shot.kind === 'spit' && shot.ownerId === mosquito.id);
    }
    expect(sawWindup).toBe(true);
    expect(sawSpit).toBe(true);
    expect(target.maxHp - target.hp).toBeCloseTo(p.mosquitoDmg ?? 0);
    expect(fx.some((event) => event.type === 'hit' && event.playerId === 'a')).toBe(true);
    // It never came to bite: it kept its distance.
    expect(Math.hypot(mosquito.x - target.x, mosquito.z - target.z)).toBeGreaterThan((p.mosquitoKeepM ?? 0) * 0.8);
  });

  it('its spit flies straight: a target that steps aside is not hit', () => {
    const { world } = makeWorld();
    const target = player(world, 'a', 0);
    const mosquito = bug(world, 'mosquito', 5);
    for (let ms = 0; ms < 4000 && world.projectiles.length === 0; ms += STEP_MS) world.step(STEP_MS);
    expect(world.projectiles).toHaveLength(1);
    target.z += 3; // out of the way
    run(world, 1500);
    expect(target.hp).toBe(target.maxHp);
    expect(world.projectiles.filter((shot) => shot.ownerId === mosquito.id && shot.travelled > 0).length).toBeLessThanOrEqual(1);
  });

  it('backs off when its target walks up to it', () => {
    const { world } = makeWorld();
    const target = player(world, 'a', 0);
    const mosquito = bug(world, 'mosquito', 1.5, withParams({ mosquitoHitMs: 60000, mosquitoWindupMs: 60000 }));
    mosquito.npc!.nextHitAt = Infinity; // only the flying matters here
    run(world, 1500);
    expect(Math.hypot(mosquito.x - target.x, mosquito.z - target.z)).toBeGreaterThan(3);
  });

  it('flies over rock, and its spit is gone when it is squashed', () => {
    const { world } = makeWorld();
    const rock = data.event.arena.obstacles.find((shape) => shape.kind === 'rock' && shape.toX === undefined);
    if (!rock) throw new Error('the test arena has no round rock');
    // The rock is right between them.
    player(world, 'a', rock.x - rock.radiusM - 3, rock.z);
    const mosquito = bug(world, 'mosquito', rock.x + rock.radiusM + 1, swarm, rock.z);
    const tick = bug(world, 'tick', rock.x + rock.radiusM + 1, swarm, rock.z);
    run(world, 1500);
    expect(mosquito.x).toBeLessThan(rock.x + rock.radiusM); // over the rock
    expect(tick.x).toBeGreaterThan(rock.x); // the walker is still going round it

    for (let ms = 0; ms < 6000 && world.projectiles.length === 0; ms += STEP_MS) world.step(STEP_MS);
    expect(world.projectiles.length).toBeGreaterThan(0);
    world.damage(mosquito, 99999, 'a');
    world.step(STEP_MS);
    expect(world.projectiles.filter((shot) => shot.ownerId === mosquito.id)).toHaveLength(0);
  });
});

describe('titan', () => {
  const once = withParams({ titanAgainChance: 0 });

  it('walks up, winds up and charges through its target, throwing it aside', () => {
    const { world } = makeWorld();
    const target = player(world, 'a', 0);
    const titan = bug(world, 'titan', 10, once);
    expect(titan.scale).toBe(p.titanScale);
    const seen: string[] = [];
    let fastest = 0;
    for (let ms = 0; ms < 9000 && target.hp === target.maxHp; ms += STEP_MS) {
      const before = titan.x;
      world.step(STEP_MS);
      fastest = Math.max(fastest, Math.abs(titan.x - before) / (STEP_MS / 1000));
      const act = enemyOf(world, titan.id)?.act;
      if (act && seen[seen.length - 1] !== act) seen.push(act);
    }
    expect(seen).toEqual(['windup', 'charge']);
    expect(target.maxHp - target.hp).toBeCloseTo(p.titanDmg ?? 0);
    expect(fastest).toBeCloseTo(p.titanChargeMps ?? 0, 0);
    expect(Math.abs(target.z - LANE_Z)).toBeGreaterThan(0.5); // thrown off the line
    // It hits each target once per charge, then catches its breath where the dash ended.
    const hpAfterHit = target.hp;
    run(world, 600);
    expect(target.hp).toBe(hpAfterHit);
    expect(enemyOf(world, titan.id)?.act).toBeUndefined();
    const restingAt = titan.x;
    run(world, (p.titanRestMs ?? 0) / 2);
    expect(titan.x).toBe(restingAt);
  });

  it('misses a target that steps aside once the dash has started', () => {
    const { world } = makeWorld();
    const target = player(world, 'a', 0);
    const titan = bug(world, 'titan', 5, once);
    for (let ms = 0; ms < 3000 && titan.npc?.act?.type !== 'charge'; ms += STEP_MS) world.step(STEP_MS);
    expect(titan.npc?.act?.type).toBe('charge');
    target.z += 4;
    run(world, 1500);
    expect(target.hp).toBe(target.maxHp);
  });

  it('a second charge follows the first about 3 times in 10', () => {
    expect(p.titanAgainChance).toBe(0.3);
    let doubles = 0;
    const rounds = 200;
    for (let seed = 1; seed <= rounds; seed += 1) {
      const { world } = makeWorld(seed);
      player(world, 'a', 0).maxHp = 1e9;
      const titan = bug(world, 'titan', 6);
      let charges = 0;
      let last: string | undefined;
      for (let ms = 0; ms < 5000; ms += STEP_MS) {
        world.step(STEP_MS);
        const act = titan.npc?.act?.type;
        if (act === 'charge' && last !== 'charge') charges += 1;
        if (act === 'rest') break;
        last = act;
      }
      expect(charges).toBeGreaterThanOrEqual(1);
      expect(charges).toBeLessThanOrEqual(2); // never a third
      if (charges === 2) doubles += 1;
    }
    expect(doubles / rounds).toBeGreaterThan(0.2);
    expect(doubles / rounds).toBeLessThan(0.4);
  });

  it('a stun during the windup breaks the charge', () => {
    const { world } = makeWorld();
    const target = player(world, 'a', 0);
    const titan = bug(world, 'titan', 4, once);
    for (let ms = 0; ms < 3000 && titan.npc?.act?.type !== 'windup'; ms += STEP_MS) world.step(STEP_MS);
    expect(titan.npc?.act?.type).toBe('windup');
    world.stun(titan, 400);
    world.step(STEP_MS);
    expect(titan.npc?.act?.type).toBe('rest');
    run(world, 300);
    expect(target.hp).toBe(target.maxHp);
  });

  it('a rock stops the dash', () => {
    const { world } = makeWorld();
    const rock = data.event.arena.obstacles.find((shape) => shape.kind === 'rock' && shape.toX === undefined);
    if (!rock) throw new Error('the test arena has no round rock');
    const titan = bug(world, 'titan', rock.x + rock.radiusM + 3, once, rock.z);
    // Mid-dash, straight at the rock.
    titan.npc!.act = { type: 'charge', angle: Math.PI, leftM: 20, hit: new Set(), again: false };
    run(world, 2000);
    expect(titan.x).toBeGreaterThan(rock.x); // it did not go through
    expect(titan.npc?.act?.type).not.toBe('charge');
  });
});
