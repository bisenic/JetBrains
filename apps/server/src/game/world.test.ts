import { describe, expect, it } from 'vitest';
import { reachOf } from '@sb/shared';
import { touchesShape } from './math';
import { GLYPH, LANE_Z, aimed, data, seekerData, geometryOf, makeWorld, place, run, tap } from './testkit';

const { attacks, event } = data;
const normal = event.scoring.difficulties.normal;

describe('loading attacks from drawings', () => {
  it('scales damage with accuracy and adds the perfect bonus', () => {
    const { world, fx } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0);
    const { min, max } = attacks.lambda.dmg;
    world.load('k', GLYPH, 'lambda', normal.fizzleBelow, false);
    world.load('k', GLYPH, 'lambda', (normal.fizzleBelow + 100) / 2, false);
    world.load('k', GLYPH, 'lambda', 100, false);
    const dmg = kodee.loaded[0]?.shots.map((shot) => shot.dmg) ?? [];
    expect(dmg[0]).toBeCloseTo(min);
    expect(dmg[1]).toBeCloseTo((min + max) / 2);
    expect(dmg[2]).toBeCloseTo(max * (1 + event.scoring.perfectBonus));
    expect(fx.filter((f) => f.type === 'perfect')).toEqual([
      { type: 'perfect', x: 0, z: LANE_Z, playerId: 'k', text: '0 warnings!' },
    ]);
    expect(kodee.bestScore).toBe(100);
  });

  it('a fizzle loads nothing and pops Syntax error!', () => {
    const { world, fx, glyphs } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0);
    expect(world.load('k', GLYPH, 'lambda', 20, true)).toBe(false);
    expect(kodee.loaded).toHaveLength(0);
    expect(glyphs).toHaveLength(0);
    expect(fx).toEqual([{ type: 'fizzle', x: 0, z: LANE_Z, playerId: 'k', text: 'Syntax error!' }]);
  });

  it('STACK: one charge per drawing up to the max, each with its own glyph', () => {
    const { world, glyphs } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0);
    const results = [1, 2, 3, 4].map(() => world.load('k', GLYPH, 'lambda', 80, false));
    expect(results).toEqual([true, true, true, false]);
    expect(kodee.loaded).toHaveLength(1);
    expect(kodee.loaded[0]?.shots).toHaveLength(attacks.lambda.charges);
    expect(glyphs.map((g) => g.id)).toEqual(['g1', 'g2', 'g3']); // sent once per drawing
    expect(glyphs[0]).toMatchObject({ playerId: 'k', shape: 'lambda', glyph: GLYPH, color: '#ffffff' });
    expect(world.me(kodee).loaded).toEqual([
      { shape: 'lambda', kind: 'stack', glyphId: 'g1', charges: 3, maxCharges: 3 },
    ]);
  });

  it('BURST: one drawing is a full clip, capped by maxLoaded clips', () => {
    const { world } = makeWorld();
    const leo = place(world, 'l', 'leo', 0);
    const results = [1, 2, 3].map(() => world.load('l', GLYPH, 'shr', 80, false));
    expect(results).toEqual([true, true, false]);
    expect(leo.loaded.map((entry) => entry.shots.length)).toEqual([2, 2]);
  });

  it('base and boost shapes share the FIFO queue', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0);
    world.load('k', GLYPH, 'lambda', 80, false);
    world.load('k', GLYPH, 'safe_call', 80, false);
    world.load('k', GLYPH, 'lambda', 80, false);
    expect(kodee.loaded.map((e) => [e.shape, e.shots.length])).toEqual([
      ['lambda', 2],
      ['safe_call', 1],
    ]);
  });
});

describe('firing', () => {
  it('tap fires one charge and respects the attack interval', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0);
    for (let i = 0; i < 3; i += 1) world.load('k', GLYPH, 'lambda', 80, false);
    tap(world, 'k');
    tap(world, 'k'); // too soon
    expect(world.projectiles).toHaveLength(1);
    expect(kodee.loaded[0]?.shots).toHaveLength(2);
    run(world, attacks.lambda.intervalMs);
    tap(world, 'k');
    expect(world.projectiles).toHaveLength(2);
    expect(world.projectiles[0]).toMatchObject({ glyphId: 'g1', ownerId: 'k', shape: 'lambda' });
    expect(world.projectiles[1]?.glyphId).toBe('g2');
  });

  it('tap auto-aims at the nearest enemy the attack can reach, whichever way the fighter faces', () => {
    expect(event.fire.autoAimConeDeg).toBe(360); // the booth setting: a tap never fires away from a reachable enemy
    const { world } = makeWorld();
    place(world, 'k', 'kodee', -4, LANE_Z, 0);
    place(world, 'ahead', 'leo', 0, LANE_Z + 1.5);
    place(world, 'behind', 'idea', -6, LANE_Z);
    world.load('k', GLYPH, 'lambda', 80, false);
    tap(world, 'k');
    expect(world.projectiles[0]?.angle).toBeCloseTo(Math.PI); // the one behind is nearer

    const far = makeWorld();
    const reach = reachOf(attacks.amp.geometry, event.arena.playerRadiusM);
    place(far.world, 'f', 'ferris', -12, LANE_Z, 1);
    place(far.world, 'outOfReach', 'leo', -12 + reach + 0.5, LANE_Z);
    far.world.load('f', GLYPH, 'amp', 80, false);
    tap(far.world, 'f');
    expect(far.world.projectiles[0]?.angle).toBe(1); // nobody reachable: straight ahead, not at a hopeless target
  });

  it('with a narrower autoAimConeDeg, tap only picks enemies inside the cone, else straight ahead', () => {
    const { world } = makeWorld(1, { ...data, event: { ...event, fire: { ...event.fire, autoAimConeDeg: 60 } } });
    place(world, 'k', 'kodee', -4, LANE_Z, 0);
    place(world, 'inCone', 'leo', 0, LANE_Z + 1.5);
    place(world, 'behind', 'idea', -6, LANE_Z);
    world.load('k', GLYPH, 'lambda', 80, false);
    world.load('k', GLYPH, 'lambda', 80, false);
    tap(world, 'k');
    expect(world.projectiles[0]?.angle).toBeCloseTo(Math.atan2(1.5, 4));

    const alone = makeWorld();
    place(alone.world, 'k', 'kodee', -4, LANE_Z, 1);
    alone.world.load('k', GLYPH, 'lambda', 80, false);
    tap(alone.world, 'k');
    expect(alone.world.projectiles[0]?.angle).toBe(1);
  });

  it('drag aims: the snapshot shows the indicator and release fires in that direction', () => {
    const { world } = makeWorld();
    place(world, 'k', 'kodee', 0, LANE_Z, 0);
    place(world, 'enemy', 'leo', 4); // auto-aim would pick this one
    world.load('k', GLYPH, 'lambda', 80, false);
    world.fireDown('k');
    expect(world.snapshot(0).players[0]?.aim).toBeUndefined();
    world.aim('k', Math.PI / 2);
    expect(world.snapshot(0).players[0]?.aim).toBeCloseTo(Math.PI / 2, 1);
    world.fireUp('k', Math.PI / 2);
    expect(world.projectiles[0]?.angle).toBeCloseTo(Math.PI / 2);
    expect(world.snapshot(0).players[0]?.aim).toBeUndefined();
  });

  it('the aim indicator disappears when aim messages stop', () => {
    const { world } = makeWorld();
    place(world, 'k', 'kodee', 0);
    world.load('k', GLYPH, 'lambda', 80, false);
    world.fireDown('k');
    world.aim('k', 1);
    run(world, event.fire.aimTimeoutMs + 100);
    expect(world.snapshot(0).players[0]?.aim).toBeUndefined();
    run(world, event.fire.holdMs + 500);
    expect(world.projectiles).toHaveLength(0); // an abandoned drag never turns into a hold
    world.fireUp('k');
    expect(world.projectiles).toHaveLength(1); // release = tap
  });

  it('tap-and-hold auto-fires a BURST at intervalMs and release adds nothing', () => {
    const { world } = makeWorld();
    const leo = place(world, 'l', 'leo', 0);
    world.load('l', GLYPH, 'shr', 80, false);
    world.load('l', GLYPH, 'shr', 80, false);
    world.fireDown('l');
    run(world, event.fire.holdMs - 50);
    expect(world.projectiles).toHaveLength(0);
    run(world, 50);
    expect(leo.loaded.reduce((n, e) => n + e.shots.length, 0)).toBe(3);
    run(world, attacks.shr.intervalMs);
    expect(leo.loaded.reduce((n, e) => n + e.shots.length, 0)).toBe(2);
    world.fireUp('l');
    run(world, 1000);
    expect(leo.loaded.reduce((n, e) => n + e.shots.length, 0)).toBe(2);
  });

  it('holding with a STACK attack waits and fires once on release', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0);
    world.load('k', GLYPH, 'lambda', 80, false);
    world.load('k', GLYPH, 'lambda', 80, false);
    world.fireDown('k');
    run(world, event.fire.holdMs + 600);
    expect(world.projectiles).toHaveLength(0);
    world.fireUp('k');
    expect(kodee.loaded[0]?.shots).toHaveLength(1);
  });

  it('an aimed BURST empties the whole clip in the locked direction', () => {
    const { world } = makeWorld();
    const leo = place(world, 'l', 'leo', 6, LANE_Z, 0);
    world.load('l', GLYPH, 'ushr', 80, false);
    world.load('l', GLYPH, 'shr', 80, false);
    aimed(world, 'l', Math.PI);
    world.setInput('l', 0, -1); // moving must not bend the clip
    run(world, attacks.ushr.intervalMs * attacks.ushr.charges);
    const clip = world.projectiles.filter((p) => p.shape === 'ushr');
    expect(clip).toHaveLength(3);
    for (const p of clip) expect(p.angle).toBeCloseTo(Math.PI);
    expect(leo.loaded.map((e) => [e.shape, e.shots.length])).toEqual([['shr', 2]]); // next clip untouched
  });

  it('blinded, stunned and dead fighters cannot fire', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0);
    world.load('k', GLYPH, 'lambda', 80, false);
    kodee.blindedUntil = world.now + 500;
    tap(world, 'k');
    expect(world.projectiles).toHaveLength(0);
    expect(world.me(kodee).blindedUntil).toBe(kodee.blindedUntil);
    run(world, 500);
    world.stun(kodee, 300);
    tap(world, 'k');
    expect(world.projectiles).toHaveLength(0);
    run(world, 300);
    tap(world, 'k');
    expect(world.projectiles).toHaveLength(1);
  });

  it('nothing loaded = nothing fired', () => {
    const { world } = makeWorld();
    place(world, 'k', 'kodee', 0);
    tap(world, 'k');
    aimed(world, 'k', 1);
    expect(world.projectiles).toHaveLength(0);
  });
});

describe('projectiles, damage and KO', () => {
  it('a projectile expires at max range and at obstacles', () => {
    const { world } = makeWorld();
    const shr = geometryOf('shr', 'projectile');
    place(world, 'l', 'leo', -6);
    world.load('l', GLYPH, 'shr', 80, false);
    tap(world, 'l');
    run(world, (shr.rangeM / shr.speedMps) * 1000 - 100);
    expect(world.projectiles).toHaveLength(1);
    run(world, 200);
    expect(world.projectiles).toHaveLength(0);

    const blocked = makeWorld();
    place(blocked.world, 'l', 'leo', 2, -1.5, 0); // rock at (6, -1.5)
    place(blocked.world, 'hidden', 'idea', 8.5, -1.5);
    blocked.world.load('l', GLYPH, 'shr', 80, false);
    aimed(blocked.world, 'l', 0);
    run(blocked.world, 1000);
    expect(blocked.world.fighter('hidden')?.hp).toBe(data.characters.idea.hp);
  });

  it('fast projectiles do not tunnel through a target between ticks', () => {
    const { world } = makeWorld();
    place(world, 's', 'leo', -4);
    const target = place(world, 't', 'kodee', -3.05); // inside the first step
    world.load('s', GLYPH, 'shr', 80, false);
    tap(world, 's');
    run(world, 100);
    expect(target.hp).toBeLessThan(target.maxHp);
  });

  it('KO gives the shooter a point, then the victim respawns with a shield', () => {
    const { world, fx } = makeWorld();
    const leo = place(world, 'l', 'leo', -4);
    const target = place(world, 't', 'idea', -1);
    target.hp = 5;
    world.load('t', GLYPH, 'bang', 80, false);
    world.load('l', GLYPH, 'shr', 80, false);
    tap(world, 'l');
    run(world, 300);
    expect(target.alive).toBe(false);
    expect(leo.kos).toBe(1);
    expect(target.deaths).toBe(1);
    expect(fx.find((f) => f.type === 'ko')).toMatchObject({ playerId: 't', text: 'l' });
    expect(world.snapshot(0).players.find((p) => p.id === 't')).toMatchObject({ state: 'dead', hp: 0 });

    run(world, event.timings.respawnMs);
    expect(target.alive).toBe(true);
    expect(target.hp).toBe(target.maxHp);
    expect(target.loaded).toHaveLength(1); // loaded attacks survive a KO
    expect(world.snapshot(0).players.find((p) => p.id === 't')?.state).toBe('shielded');
    expect(world.damage(target, 50, 'l')).toBe(0);
    run(world, event.timings.spawnShieldMs);
    expect(world.snapshot(0).players.find((p) => p.id === 't')?.state).toBe('alive');
    expect(world.damage(target, 50, 'l')).toBe(50);
  });

  it('ranks by KOs first, then score', () => {
    const { world } = makeWorld();
    const a = place(world, 'a', 'kodee', -4);
    const b = place(world, 'b', 'leo', 0);
    const c = place(world, 'c', 'idea', 4);
    a.dmgDealt = 500;
    b.kos = 1;
    c.kos = 1;
    c.dmgDealt = 40;
    expect(world.ranking(100, 1)).toEqual([
      { id: 'c', name: 'c', character: 'idea', kos: 1, score: 140 },
      { id: 'b', name: 'b', character: 'leo', kos: 1, score: 100 },
      { id: 'a', name: 'a', character: 'kodee', kos: 0, score: 500 },
    ]);
  });
});

describe('movement', () => {
  it('moves at character speed, faces the direction, and normalizes diagonals', () => {
    const { world } = makeWorld();
    const storm = place(world, 's', 'storm', 0, LANE_Z);
    world.setInput('s', -1, 0);
    run(world, 1000);
    expect(storm.x).toBeCloseTo(-event.arena.moveSpeedMps * data.characters.storm.speed);
    expect(storm.rot).toBeCloseTo(Math.PI);

    const kodee = place(world, 'k', 'kodee', 0, 6);
    world.setInput('k', 1, 1); // magnitude 1.41: must not be faster
    run(world, 200);
    expect(Math.hypot(kodee.x, kodee.z - 6)).toBeCloseTo(event.arena.moveSpeedMps * 0.2);
  });

  it('stays inside the arena and out of obstacles', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0, LANE_Z);
    world.setInput('k', 0, -1);
    run(world, 3000);
    expect(kodee.z).toBeCloseTo(-(event.arena.halfDepthM - event.arena.playerRadiusM));

    const obstacle = event.arena.obstacles[0]!;
    const leo = place(world, 'l', 'leo', obstacle.x - 3, obstacle.z);
    world.setInput('l', 1, 0);
    run(world, 2000);
    const gap = Math.hypot(leo.x - obstacle.x, leo.z - obstacle.z);
    expect(gap).toBeGreaterThanOrEqual(obstacle.radiusM + event.arena.playerRadiusM - 1e-6);
  });

  it('spawns fighters apart, inside the arena, off the obstacles', () => {
    const { world } = makeWorld(7);
    const ids = ['a', 'b', 'c', 'd'];
    const characters = ['kodee', 'leo', 'idea', 'ferris'] as const;
    const fighters = ids.map((id, i) => world.addFighter({ id, name: id, color: '#fff', character: data.characters[characters[i]!] }));
    for (const f of fighters) {
      expect(Math.abs(f.x)).toBeLessThan(event.arena.halfWidthM);
      expect(Math.abs(f.z)).toBeLessThan(event.arena.halfDepthM);
      for (const shape of [...event.arena.obstacles, ...event.arena.water]) {
        expect(touchesShape(shape, f.x, f.z, event.arena.playerRadiusM)).toBe(false);
      }
      for (const other of fighters) if (other !== f) expect(Math.hypot(f.x - other.x, f.z - other.z)).toBeGreaterThan(3);
    }
  });
});

describe('arena shapes', () => {
  it('a wall is a rounded bar: it blocks along its whole length and shots stop at it', () => {
    const wall = event.arena.obstacles.find((o) => o.kind === 'wall' && o.toX === o.x)!; // runs along z
    const midZ = (wall.z + (wall.toZ ?? wall.z)) / 2;
    const { world } = makeWorld();
    const leo = place(world, 'l', 'leo', wall.x - 3, midZ);
    const target = place(world, 't', 'idea', wall.x + 2, midZ);
    world.setInput('l', 1, 0);
    run(world, 2000);
    expect(leo.x).toBeCloseTo(wall.x - wall.radiusM - event.arena.playerRadiusM);
    world.setInput('l', 0, 0);
    world.load('l', GLYPH, 'shr', 80, false);
    aimed(world, 'l', 0);
    run(world, 1000);
    expect(target.hp).toBe(data.characters.idea.hp);
  });

  it('water stops feet but not shots', () => {
    const pond = event.arena.water[0]!;
    const { world } = makeWorld();
    const leo = place(world, 'l', 'leo', pond.x - 4, pond.z);
    const target = place(world, 't', 'idea', pond.x + 2.5, pond.z);
    world.setInput('l', 1, 0);
    run(world, 600);
    world.setInput('l', 0, 0);
    expect(touchesShape(pond, leo.x, leo.z, event.arena.playerRadiusM - 1e-6)).toBe(false);
    expect(leo.x).toBeLessThan(pond.x);
    world.load('l', GLYPH, 'shr', 80, false);
    aimed(world, 'l', 0);
    run(world, 1000);
    expect(target.hp).toBeLessThan(data.characters.idea.hp);
  });
});

describe('firing rules: nothing the player asks for is swallowed', () => {
  it('quick taps during the cooldown fire one after another, as soon as the attack allows', () => {
    const { world } = makeWorld();
    place(world, 'k', 'kodee', 0);
    for (let i = 0; i < 3; i += 1) world.load('k', GLYPH, 'lambda', 80, false);
    tap(world, 'k');
    expect(world.projectiles).toHaveLength(1); // the first tap fires at once, not on the next tick
    run(world, 150);
    tap(world, 'k'); // 200 ms before the cooldown ends
    expect(world.projectiles).toHaveLength(1);
    run(world, attacks.lambda.intervalMs - 150);
    expect(world.fighter('k')?.loaded[0]?.shots).toHaveLength(1); // fired the moment it could
    tap(world, 'k');
    run(world, attacks.lambda.intervalMs);
    expect(world.fighter('k')?.loaded).toHaveLength(0); // three taps, three shots
  });

  it('a buffered aimed shot keeps its direction', () => {
    const { world } = makeWorld();
    place(world, 'k', 'kodee', 0);
    world.load('k', GLYPH, 'lambda', 80, false);
    world.load('k', GLYPH, 'lambda', 80, false);
    tap(world, 'k');
    run(world, 100);
    aimed(world, 'k', Math.PI / 2);
    run(world, attacks.lambda.intervalMs);
    const angles = world.projectiles.filter((p) => !p.returning).map((p) => p.angle);
    expect(angles.some((a) => Math.abs(a - Math.PI / 2) < 1e-6)).toBe(true);
  });

  it('a buffered shot is dropped after bufferMs, and never survives a KO', () => {
    const slow = makeWorld(1, { ...data, event: { ...event, fire: { ...event.fire, bufferMs: 100 } } });
    place(slow.world, 'k', 'kodee', 0);
    slow.world.load('k', GLYPH, 'lambda', 80, false);
    slow.world.load('k', GLYPH, 'lambda', 80, false);
    tap(slow.world, 'k');
    tap(slow.world, 'k'); // the cooldown (350 ms) is longer than the buffer
    run(slow.world, 1000);
    expect(slow.world.fighter('k')?.loaded[0]?.shots).toHaveLength(1);

    const { world } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0);
    world.load('k', GLYPH, 'lambda', 80, false);
    world.load('k', GLYPH, 'lambda', 80, false);
    tap(world, 'k');
    tap(world, 'k');
    world.damage(kodee, 1000, 'k');
    expect(kodee.queuedShot).toBeNull();
  });

  it('with nothing loaded, or while blinded, a tap is not kept for later', () => {
    const { world } = makeWorld();
    const kodee = place(world, 'k', 'kodee', 0);
    tap(world, 'k');
    expect(kodee.queuedShot).toBeNull();
    world.load('k', GLYPH, 'lambda', 80, false);
    kodee.blindedUntil = world.now + 200;
    tap(world, 'k');
    run(world, 400);
    expect(world.projectiles).toHaveLength(0);
  });

  it('a press that came before the phone knew about the new attack still fires', () => {
    const { world } = makeWorld();
    place(world, 'k', 'kodee', 0);
    world.fireDown('k'); // finger down with nothing loaded yet
    world.load('k', GLYPH, 'lambda', 80, false);
    world.fireUp('k');
    expect(world.projectiles).toHaveLength(1);
  });
});

describe('snapshot: the next attack', () => {
  it('names the shape of every loaded entry, next shot first, so the screen can draw the real aim indicator', () => {
    const { world } = makeWorld();
    place(world, 'k', 'kodee', 0);
    world.load('k', GLYPH, 'lambda', 80, false);
    world.load('k', GLYPH, 'lambda', 80, false);
    world.load('k', GLYPH, 'safe_call', 80, false);
    expect(world.snapshot(0).players[0]?.loaded).toEqual([
      { glyphId: 'g1', shape: 'lambda', charges: 2 },
      { glyphId: 'g3', shape: 'safe_call', charges: 1 },
    ]);
  });
});

describe('balance switches and line of sight', () => {
  it('ammoMultiplier: one drawing gives N times the shots (STACK and BURST), 1 = attacks.json as is', () => {
    const triple = makeWorld(1, { ...data, event: { ...event, drawing: { ...event.drawing, ammoMultiplier: 3 } } });
    const kodee = place(triple.world, 'k', 'kodee', 0);
    triple.world.load('k', GLYPH, 'lambda', 80, false);
    expect(kodee.loaded[0]?.shots).toHaveLength(3);
    expect(kodee.loaded[0]?.maxCharges).toBe(attacks.lambda.charges * 3);
    const leo = place(triple.world, 'l', 'leo', 2);
    triple.world.load('l', GLYPH, 'shr', 80, false);
    expect(leo.loaded[0]?.shots).toHaveLength(attacks.shr.charges * 3);

    const single = makeWorld();
    const k1 = place(single.world, 'k', 'kodee', 0);
    single.world.load('k', GLYPH, 'lambda', 80, false);
    expect(k1.loaded[0]?.shots).toHaveLength(1);
  });

  it('a tap never auto-aims at an enemy behind an obstacle', () => {
    const { world } = makeWorld();
    place(world, 'k', 'kodee', 2, -1.5, Math.PI / 2); // the rock at (6, -1.5) is between
    place(world, 'hidden', 'leo', 10, -1.5);
    world.load('k', GLYPH, 'lambda', 80, false);
    tap(world, 'k');
    expect(world.projectiles[0]?.angle).toBeCloseTo(Math.PI / 2); // straight ahead, not into the rock
  });

  it('a homing shot with `fovDeg` only chases what is inside its field of view', () => {
    const { world } = makeWorld(1, seekerData());
    place(world, 'shooter', 'leo', -8, LANE_Z, 0);
    place(world, 'beside', 'leo', -8, LANE_Z + 4); // 90 degrees off the throw: outside a 100 degree view
    world.load('shooter', GLYPH, 'shr', 80, false);
    aimed(world, 'shooter', 0);
    run(world, 300);
    expect(world.projectiles[0]?.angle).toBeCloseTo(0);
  });
});
