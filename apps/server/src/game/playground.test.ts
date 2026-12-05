import { describe, expect, it } from 'vitest';
import type { ServerToPhone, ServerToScreen, Snapshot } from '@sb/shared';
import { Game, TICK_MS } from './game';
import { mulberry32 } from './math';
import {
  PLAYGROUND_DUMMY_BACK_MS,
  PLAYGROUND_DUMMY_SPOTS,
  isPlaygroundDummy,
  parsePlaygroundAction,
  type PlaygroundAction,
} from './playground';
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

const DUMMIES = PLAYGROUND_DUMMY_SPOTS.length;
const bugs = (snapshot?: Snapshot) => (snapshot?.enemies ?? []).filter((enemy) => !isPlaygroundDummy(enemy.id));

describe('playground', () => {
  it('has three practice dummies: they stand still, hurt nobody and come back after a knock-out', () => {
    const t = setup();
    const ana = t.join('Ana');
    t.act(ana.id, { action: 'enter' });
    t.tick(100);
    expect(DUMMIES).toBe(3);
    const spots = () => t.snapshot()?.enemies?.map(({ x, z }) => ({ x, z }));
    expect(spots()).toEqual(PLAYGROUND_DUMMY_SPOTS);

    // Standing on a dummy for a while costs nothing, and the dummy does not walk off.
    const world = t.game.world;
    const fighter = world?.fighter(ana.id);
    const dummy = world?.fighter('pdummy1');
    if (!world || !fighter || !dummy) throw new Error('no fighter');
    fighter.shieldUntil = 0;
    fighter.x = dummy.x + 0.2;
    fighter.z = dummy.z;
    t.tick(3000);
    expect(fighter.hp).toBe(fighter.maxHp);
    expect(Math.hypot(dummy.x - PLAYGROUND_DUMMY_SPOTS[0]!.x, dummy.z - PLAYGROUND_DUMMY_SPOTS[0]!.z)).toBeLessThan(1.5);

    world.damage(dummy, 9999, ana.id);
    t.tick(200);
    expect(t.snapshot()?.enemies).toHaveLength(DUMMIES - 1);
    t.tick(PLAYGROUND_DUMMY_BACK_MS + 200);
    expect(t.snapshot()?.enemies).toHaveLength(DUMMIES);
    expect(t.game.world?.fighter('pdummy1')).toMatchObject({ hp: 100, ...PLAYGROUND_DUMMY_SPOTS[0] });
    expect(t.game.phase).toBe('playing');
  });

  it('people join while it runs, each as a different fighter', () => {
    const t = setup();
    const ana = t.join('Ana');
    t.act(ana.id, { action: 'character', id: data.event.enabledCharacters[0]! });
    const ids = [ana, ...['Bo', 'Cy', 'Di'].map((name) => t.join(name))].map((member) => member.id);
    t.tick(100);
    const played = ids.map((id) => t.game.world?.fighter(id)?.character.id);
    expect(played.every(Boolean)).toBe(true);
    expect(new Set(played).size).toBe(ids.length);
  });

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

  it('changes the fighter in place, but never to one somebody else plays', () => {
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
    expect(t.act(bo.id, { action: 'character', id: 'ferris' })).toBe(false); // Ana has it
    expect(t.game.playgroundState(bo).taken).toEqual(['ferris']);
    expect(t.act(bo.id, { action: 'character', id: 'kodee' })).toBe(true); // the one Ana let go
    t.tick(100);
    const after = t.game.world?.fighter(ana.id);
    expect(after).toMatchObject({ x: 3, z: -2, maxHp: data.characters.ferris.hp });
    expect(after?.character.id).toBe('ferris');
    expect(t.me(ana.id)?.targetShape).toBe(data.characters.ferris.base);
    expect(t.snapshot()?.players.map((p) => p.character)).toEqual(['ferris', 'kodee']);
    expect(t.act(ana.id, { action: 'character', id: 'nobody' as 'kodee' })).toBe(false);
  });

  it('lets bugs in and clears them, in a mode that has none of its own', () => {
    const t = setup();
    const ana = t.join('Ana');
    t.act(ana.id, { action: 'enter' });
    t.tick(100);
    expect(bugs(t.snapshot())).toHaveLength(0);

    t.act(ana.id, { action: 'bugs', count: 5 });
    t.tick(100);
    expect(bugs(t.snapshot())).toHaveLength(5);
    expect(t.game.playgroundState(ana).bugs).toBe(5);
    // The bugs come for the player.
    expect(t.game.world?.enemiesOf('pbug1').map((f) => f.id)).toContain(ana.id);

    for (let i = 0; i < 10; i += 1) t.act(ana.id, { action: 'bugs', count: 20 });
    expect(t.game.world?.npcs().length).toBe(40 + DUMMIES); // capped

    t.act(ana.id, { action: 'clearBugs' });
    t.tick(100);
    expect(bugs(t.snapshot())).toEqual([]);
    expect(t.snapshot()?.enemies).toHaveLength(DUMMIES); // the dummies stay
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
    expect(t.game.world?.npcs()).toHaveLength(DUMMIES); // a fresh field: only the dummies

    t.act(ana.id, { action: 'mode', mode: 'bug_swarm' });
    t.tick(200);
    expect(t.phone.findLast((m) => m.to === ana.id && m.t === 'phase')?.d).toMatchObject({ phase: 'playing', mode: 'bug_swarm', endsAt: 0 });
    expect(bugs(t.snapshot()).length).toBeGreaterThan(0); // the mode's own first wave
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
