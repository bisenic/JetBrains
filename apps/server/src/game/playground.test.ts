import { describe, expect, it } from 'vitest';
import type { ServerToPhone, ServerToScreen, Snapshot } from '@sb/shared';
import { Game, TICK_MS } from './game';
import { mulberry32 } from './math';
import { parsePlaygroundAction, type PlaygroundAction } from './playground';
import { GLYPH, data } from './testkit';

type PhoneMsg = { to: string; t: keyof ServerToPhone; d: unknown };
type ScreenMsg = { t: keyof ServerToScreen; d: unknown };

function setup() {
  const phone: PhoneMsg[] = [];
  const screen: ScreenMsg[] = [];
  let now = 1_000_000;
  const game = new Game({
    data,
    joinUrl: () => 'http://booth',
    rng: mulberry32(5),
    out: { toPhone: (to, t, d) => void phone.push({ to, t, d }), toScreens: (t, d) => void screen.push({ t, d }) },
  });
  return {
    game,
    phone,
    join: (name: string) => game.join({ name }, now, () => undefined),
    act: (id: string, action: PlaygroundAction) => game.playground(id, action, now),
    tick(ms = TICK_MS) {
      for (let elapsed = 0; elapsed < ms; elapsed += TICK_MS) game.tick((now += TICK_MS));
    },
    me: (id: string) => phone.findLast((m) => m.to === id && m.t === 'me')?.d as ServerToPhone['me'] | undefined,
    snapshot: () => screen.findLast((m) => m.t === 'snapshot')?.d as Snapshot | undefined,
  };
}

describe('playground', () => {
  it('one phone alone opens it from the lobby, as the fighter it asked for', () => {
    const t = setup();
    const ana = t.join('Ana');
    expect(t.game.playgroundState(ana)).toMatchObject({ active: false, boost: false, bugs: 0 });

    expect(t.act(ana.id, { action: 'character', id: 'py' })).toBe(true);
    t.tick(200);
    expect(t.game.phase).toBe('playing');
    expect(t.game.phaseEndsAt).toBe(0); // no timer
    expect(t.game.playgroundState(ana)).toMatchObject({ active: true, mode: 'deathmatch', character: 'py' });
    expect(t.me(ana.id)?.character).toBe('py');
    expect(t.snapshot()?.players.map((p) => p.character)).toEqual(['py']);
  });

  it('changes the fighter in place, and two people may play the same one', () => {
    const t = setup();
    const ana = t.join('Ana');
    const bo = t.join('Bo');
    t.act(ana.id, { action: 'character', id: 'kodee' });
    t.tick(100);
    const before = t.game.world?.fighter(ana.id);
    expect(t.game.world?.fighter(bo.id)).toBeDefined(); // everybody connected is in
    if (!before) throw new Error('no fighter');
    before.x = 3;
    before.z = -2;

    expect(t.act(ana.id, { action: 'character', id: 'ferris' })).toBe(true);
    expect(t.act(bo.id, { action: 'character', id: 'ferris' })).toBe(true);
    t.tick(100);
    const after = t.game.world?.fighter(ana.id);
    expect(after).toMatchObject({ x: 3, z: -2, maxHp: data.characters.ferris.hp });
    expect(after?.character.id).toBe('ferris');
    expect(t.me(ana.id)?.targetShape).toBe(data.characters.ferris.base);
    expect(t.snapshot()?.players.map((p) => p.character)).toEqual(['ferris', 'ferris']);
    expect(t.act(ana.id, { action: 'character', id: 'nobody' as 'kodee' })).toBe(false);
  });

  it('lets bugs in and clears them, in a mode that has none of its own', () => {
    const t = setup();
    const ana = t.join('Ana');
    t.act(ana.id, { action: 'enter' });
    t.tick(100);
    expect(t.snapshot()?.enemies).toBeUndefined();

    t.act(ana.id, { action: 'bugs', count: 5 });
    t.tick(100);
    expect(t.snapshot()?.enemies).toHaveLength(5);
    expect(t.game.playgroundState(ana).bugs).toBe(5);
    // The bugs come for the player.
    expect(t.game.world?.enemiesOf('pbug1').map((f) => f.id)).toEqual([ana.id]);

    for (let i = 0; i < 10; i += 1) t.act(ana.id, { action: 'bugs', count: 20 });
    expect(t.game.world?.npcs().length).toBe(40); // capped

    t.act(ana.id, { action: 'clearBugs' });
    t.tick(100);
    expect(t.snapshot()?.enemies).toEqual([]);
  });

  it('changes the mode and keeps the fighters; in Production Bug the one who asked is the Bug', () => {
    const t = setup();
    const ana = t.join('Ana');
    const bo = t.join('Bo');
    t.act(ana.id, { action: 'character', id: 'leo' });
    t.act(ana.id, { action: 'bugs', count: 3 });

    expect(t.act(bo.id, { action: 'mode', mode: 'production_bug' })).toBe(true);
    t.tick(100);
    expect(t.game.mode).toBe('production_bug');
    expect(t.game.world?.fighter(ana.id)?.character.id).toBe('leo');
    expect(t.game.world?.fighter(bo.id)?.scale).toBe(data.modes.production_bug.params.bugScale);
    expect(t.game.world?.npcs()).toHaveLength(0); // a fresh field

    t.act(ana.id, { action: 'mode', mode: 'bug_swarm' });
    t.tick(200);
    expect(t.phone.findLast((m) => m.to === ana.id && m.t === 'phase')?.d).toMatchObject({ phase: 'playing', mode: 'bug_swarm', endsAt: 0 });
    expect(t.snapshot()?.enemies?.length).toBeGreaterThan(0); // the mode's own first wave
  });

  it('boost switches the target shape; heal fills hp and brings a knocked-out fighter back', () => {
    const t = setup();
    const ana = t.join('Ana');
    t.act(ana.id, { action: 'character', id: 'kodee' });
    t.tick(100);
    t.act(ana.id, { action: 'boost' });
    t.tick(200);
    expect(t.me(ana.id)?.targetShape).toBe(data.characters.kodee.boost);
    expect(t.game.playgroundState(ana).boost).toBe(true);
    t.game.onPhone(ana.id, 'draw', { glyph: GLYPH, localScore: 90 }, 0);
    expect(t.game.world?.fighter(ana.id)?.loaded[0]?.shape).toBe(data.characters.kodee.boost);
    t.act(ana.id, { action: 'boost' });
    t.tick(200);
    expect(t.me(ana.id)?.targetShape).toBe(data.characters.kodee.base);

    const world = t.game.world;
    const fighter = world?.fighter(ana.id);
    if (!world || !fighter) throw new Error('no fighter');
    fighter.shieldUntil = 0;
    world.damage(fighter, 30, 'nobody');
    t.act(ana.id, { action: 'heal' });
    expect(fighter.hp).toBe(fighter.maxHp);
    world.damage(fighter, 9999, 'nobody');
    expect(fighter.alive).toBe(false);
    t.act(ana.id, { action: 'heal' });
    t.tick(100);
    expect(fighter.alive).toBe(true);
  });

  it('never ends on its own, admits whoever joins, and exit goes back to the lobby', () => {
    const t = setup();
    const ana = t.join('Ana');
    t.act(ana.id, { action: 'mode', mode: 'bug_swarm' });
    const fighter = t.game.world?.fighter(ana.id);
    if (!fighter) throw new Error('no fighter');
    fighter.shieldUntil = 0;
    t.game.world?.damage(fighter, 9999, 'nobody'); // everybody down: a real Bug Swarm round would be over
    t.tick(data.event.roundSeconds * 1000 + 5000);
    expect(t.game.phase).toBe('playing');

    const late = t.join('Late');
    expect(t.game.world?.fighter(late.id)).toBeDefined();

    expect(t.act(late.id, { action: 'exit' })).toBe(true);
    expect(t.game.phase).toBe('attract');
    expect(t.game.playgroundState(ana)).toMatchObject({ active: false, bugs: 0 });
    expect(t.game.world).toBeNull();
  });

  it('reads only well-formed actions', () => {
    expect(parsePlaygroundAction({ action: 'character', id: 'air', token: 'x' })).toEqual({ action: 'character', id: 'air' });
    expect(parsePlaygroundAction({ action: 'bugs', count: 5 })).toEqual({ action: 'bugs', count: 5 });
    for (const bad of [null, 'heal', {}, { action: 'character', id: 'x' }, { action: 'mode' }, { action: 'bugs', count: 500 }, { action: 'bugs', count: 1.5 }, { action: 'win' }]) {
      expect(parsePlaygroundAction(bad)).toBeNull();
    }
  });
});
