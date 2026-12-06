import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, STEP_MS, data, geometryOf, makeWorld, place, run, tap } from '../game/testkit';
import type { World } from '../game/world';

describe('effect: summon (Py ~ snake)', () => {
  const { intervalMs } = data.attacks.tilde;
  const { hp, lifeMs, biteMs } = data.attacks.tilde.effect.params;
  const { rangeM } = geometryOf('tilde', 'spot');

  /** Py at x = -6 with one snake out. */
  function withSnake() {
    const made = makeWorld();
    const py = place(made.world, 'py', 'py', -6);
    made.world.load('py', GLYPH, 'tilde', 80, false);
    const dmg = py.loaded[0]?.shots[0]?.dmg ?? 0;
    tap(made.world, 'py');
    const snake = made.world.summons('py')[0];
    if (!snake) throw new Error('no snake');
    return { ...made, py, dmg, snake };
  }

  function summonAgain(world: World): void {
    run(world, intervalMs);
    world.load('py', GLYPH, 'tilde', 80, false);
    tap(world, 'py');
  }

  it('puts a snake with its own HP in front of Py, as a summon and not as a shot, player or bug', () => {
    const { world, snake } = withSnake();
    expect(world.projectiles).toHaveLength(0);
    expect(snake.maxHp).toBe(hp);
    const snapshot = world.snapshot(0);
    expect(snapshot.summons).toEqual([{ id: snake.id, x: -6 + rangeM, z: LANE_Z, rot: 0, hp, maxHp: hp, ownerId: 'py' }]);
    expect(snapshot.players.map((p) => p.id)).toEqual(['py']);
    expect(world.npcs()).toEqual([]);
  });

  it("slithers to the nearest enemy and bites every biteMs; the damage and the KO are Py's", () => {
    const { world, py, dmg, snake } = withSnake();
    const target = place(world, 'target', 'kodee', 0);
    for (let i = 0; i < 100 && target.hp === target.maxHp; i += 1) world.step(STEP_MS);
    expect(target.hp).toBeCloseTo(target.maxHp - dmg);
    expect(snake.x).toBeGreaterThan(-2); // it walked there
    run(world, biteMs!);
    expect(target.hp).toBeCloseTo(target.maxHp - 2 * dmg);
    expect(py.dmgDealt).toBeCloseTo(2 * dmg);

    target.hp = 1;
    run(world, biteMs!);
    expect(target.alive).toBe(false);
    expect(py.kos).toBe(1);
  });

  it("is on Py's side: neither can hurt the other", () => {
    const { world, snake } = withSnake();
    place(world, 'other', 'kodee', 5);
    expect(world.enemiesOf('py').map((f) => f.id)).toEqual(['other']);
    expect(world.enemiesOf(snake.id).map((f) => f.id)).toEqual(['other']);
    expect(world.enemiesOf('other').map((f) => f.id)).toEqual(['py', snake.id]);
  });

  it("takes the shots of Py's enemies, and dies without a KO for anyone", () => {
    const { world, fx, py, snake } = withSnake();
    const leo = place(world, 'leo', 'leo', 0, LANE_Z, Math.PI);
    world.load('leo', GLYPH, 'shr', 80, false);
    tap(world, 'leo');
    run(world, 300);
    expect(snake.hp).toBeLessThan(hp!);
    expect(py.hp).toBe(py.maxHp); // the snake was in the way

    world.damage(snake, 999, 'leo');
    world.step(STEP_MS);
    expect(world.summons()).toEqual([]);
    expect(world.snapshot(0).summons).toBeUndefined();
    expect(leo.kos).toBe(0);
    expect(fx.some((f) => f.type === 'ko')).toBe(false);
  });

  it('disappears after lifeMs', () => {
    const { world } = withSnake();
    run(world, lifeMs! - 100);
    expect(world.summons()).toHaveLength(1);
    run(world, 200);
    expect(world.summons()).toHaveLength(0);
  });

  it('disappears when Py is knocked out or leaves', () => {
    const first = withSnake();
    place(first.world, 'leo', 'leo', 10);
    first.world.damage(first.py, 999, 'leo');
    first.world.step(STEP_MS);
    expect(first.world.summons()).toHaveLength(0);

    const second = withSnake();
    second.world.removeFighter('py');
    expect(second.world.summons()).toHaveLength(0);
  });

  it('has no limit: every shot adds a snake, and the earlier ones stay', () => {
    const { world, snake } = withSnake();
    for (let i = 0; i < 5; i += 1) summonAgain(world);
    const mine = world.summons('py');
    expect(mine).toHaveLength(6);
    expect(mine).toContain(snake);
  });
});
