import { describe, expect, it } from 'vitest';
import { GLYPH, LANE_Z, data, makeWorld, place, tap } from '../game/testkit';

describe('effect: heal (Idea ✓)', () => {
  const { amount, teamRadiusM } = data.attacks.check.effect.params;

  it('heals Idea, capped at max HP, and emits fx heal', () => {
    const { world, fx } = makeWorld();
    const idea = place(world, 'idea', 'idea', 0);
    const other = place(world, 'other', 'kodee', 1);
    idea.hp = 50;
    other.hp = 50;
    world.load('idea', GLYPH, 'check', 80, false);
    tap(world, 'idea');
    expect(world.projectiles).toHaveLength(0);
    expect(idea.hp).toBe(50 + amount!);
    expect(other.hp).toBe(50); // free for all: nobody else
    expect(fx.filter((f) => f.type === 'heal')).toEqual([{ type: 'heal', x: 0, z: LANE_Z, playerId: 'idea', value: amount }]);

    idea.hp = idea.maxHp - 5;
    world.load('idea', GLYPH, 'check', 80, false);
    world.step(data.attacks.check.intervalMs);
    tap(world, 'idea');
    expect(idea.hp).toBe(idea.maxHp);
  });

  it('in team modes, also heals teammates within the radius', () => {
    const { world } = makeWorld();
    const idea = place(world, 'idea', 'idea', 0);
    const near = place(world, 'near', 'kodee', teamRadiusM! - 0.5);
    const away = place(world, 'away', 'leo', teamRadiusM! + 2);
    const foe = place(world, 'foe', 'idea', -1);
    idea.team = near.team = away.team = 0;
    foe.team = 1;
    for (const f of [idea, near, away, foe]) f.hp = 40;
    world.load('idea', GLYPH, 'check', 80, false);
    tap(world, 'idea');
    expect(idea.hp).toBe(40 + amount!);
    expect(near.hp).toBe(40 + amount!);
    expect(away.hp).toBe(40);
    expect(foe.hp).toBe(40);
  });
});
