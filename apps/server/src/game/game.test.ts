import { describe, expect, it } from 'vitest';
import {
  DISCONNECT_GRACE_MS,
  type MePayload,
  type ModeId,
  type Phase,
  type ServerToPhone,
  type ServerToScreen,
  type Snapshot,
} from '@sb/shared';
import { Game, TICK_MS } from './game';
import { mulberry32 } from './math';
import { GLYPH, data as allData } from './testkit';

type PhoneMsg = { [K in keyof ServerToPhone]: { to: string; t: K; d: ServerToPhone[K] } }[keyof ServerToPhone];
type ScreenMsg = { [K in keyof ServerToScreen]: { t: K; d: ServerToScreen[K] } }[keyof ServerToScreen];

const data = allData;
const { timings, roundSeconds } = data.event;
/** How many can play at once: one character each, at most `maxPlayers`. */
const capacity = Math.min(data.event.enabledCharacters.length, data.event.maxPlayers);

/** A game with a fake clock and recorded outgoing messages. */
function setup(seed = 3, enabledModes: ModeId[] = ['deathmatch'], autoStart = true) {
  // The older tests are about the lobby and the simulation, so they run with Deathmatch only;
  // the mode tests at the bottom pass the modes they need.
  const data = { ...allData, event: { ...allData.event, enabledModes } };
  const phone: PhoneMsg[] = [];
  const screen: ScreenMsg[] = [];
  let now = 1_000_000;
  const game = new Game({
    data,
    joinUrl: () => 'http://booth',
    rng: mulberry32(seed),
    out: {
      toPhone: (to, t, d) => void phone.push({ to, t, d } as PhoneMsg),
      toScreens: (t, d) => void screen.push({ t, d } as ScreenMsg),
    },
  });
  const api = {
    game,
    phone,
    screen,
    now: () => now,
    join: (name: string, token?: string) => game.join({ name, token }, now, () => undefined),
    tick(ms = TICK_MS) {
      for (let elapsed = 0; elapsed < ms; elapsed += TICK_MS) {
        now += TICK_MS;
        // A round only starts when the operator says so. Most tests are not about that: they keep "pressing start".
        if (autoStart) game.start(now);
        game.tick(now);
      }
    },
    send: <K extends Parameters<Game['onPhone']>[1]>(id: string, event: K, payload: Parameters<typeof game.onPhone<K>>[2]) =>
      game.onPhone(id, event, payload, now),
    last<K extends keyof ServerToPhone>(to: string, t: K): ServerToPhone[K] | undefined {
      const found = phone.findLast((m) => m.to === to && m.t === t);
      return found?.d as ServerToPhone[K] | undefined;
    },
    lastSnapshot: (): Snapshot | undefined => screen.findLast((m) => m.t === 'snapshot')?.d as Snapshot | undefined,
    phases: (): Phase[] => screen.filter((m) => m.t === 'phase').map((m) => (m.d as { phase: Phase }).phase),
    /** Join, take the first free fighter and say ready: someone the operator's start will let play. */
    enter(name: string) {
      const member = api.join(name);
      const taken = api.last(member.id, 'lobbyState')?.taken ?? [];
      const free = data.event.enabledCharacters.find((c) => !taken.includes(c));
      if (free) api.send(member.id, 'pickCharacter', { id: free });
      api.send(member.id, 'ready', { ready: true });
      return member;
    },
    /** Two ready players and the operator's start: a round is running. */
    startRound() {
      const a = api.enter('Ada');
      const b = api.enter('Bob');
      api.tick();
      return { a, b };
    },
  };
  return api;
}

describe('lobby and phases', () => {
  it('the lobby counts down once everybody is ready; the operator can start sooner; results wait for the players', () => {
    const t = setup(3, ['deathmatch'], false);
    const ada = t.enter('Ada');
    const bob = t.join('Bob');
    t.tick(30_000);
    expect(t.game.phase).toBe('attract'); // Bob has no fighter yet: no countdown
    expect(t.game.phaseEndsAt).toBe(0);

    const taken = t.last(bob.id, 'lobbyState')?.taken ?? [];
    t.send(bob.id, 'pickCharacter', { id: data.event.enabledCharacters.find((c) => !taken.includes(c))! });
    t.send(bob.id, 'ready', { ready: true });
    t.tick();
    expect(t.game.phaseEndsAt).toBe(t.now() + timings.lobbyCountdownMs);
    expect(t.last(ada.id, 'phase')).toMatchObject({ phase: 'attract', endsAt: t.game.phaseEndsAt });

    t.send(bob.id, 'ready', { ready: false }); // a change of heart stops it
    t.tick();
    expect(t.game.phaseEndsAt).toBe(0);
    expect(t.last(ada.id, 'phase')).toMatchObject({ phase: 'attract', endsAt: 0 });

    t.send(bob.id, 'ready', { ready: true });
    t.tick(timings.lobbyCountdownMs - 500);
    expect(t.game.phase).toBe('attract');
    t.tick(1000);
    expect(t.game.phase).toBe('playing'); // at zero the round starts by itself
    t.game.toLobby(t.now());
    expect(t.game.phase).toBe('attract');

    t.send(ada.id, 'ready', { ready: true });
    t.send(bob.id, 'ready', { ready: true });
    expect(t.game.start(t.now())).toBe(true); // the operator does not have to wait for the countdown
    expect(t.game.phase).toBe('playing');
    expect(t.game.start(t.now())).toBe(false); // only from the lobby
    t.tick(roundSeconds * 1000 + 500);
    expect(t.game.phase).toBe('results');
    t.tick(60_000);
    expect(t.game.phase).toBe('results');

    t.send(ada.id, 'toLobby', {}); // one player is enough
    expect(t.game.phase).toBe('attract');
    expect(ada.character).toBeDefined(); // the fighter stays
    expect(ada.ready).toBe(false); // the ready does not
    expect(t.game.start(t.now())).toBe(false);
  });

  it('does not start with too few players', () => {
    const t = setup(3, ['deathmatch'], false);
    t.join('Ada');
    expect(t.game.start(t.now())).toBe(false);
    expect(t.game.phase).toBe('attract');
  });

  it('pause freezes the round and resume pushes the clock back', () => {
    const t = setup();
    const { a } = t.startRound();
    expect(t.game.phase).toBe('playing');
    t.tick(1000);
    const endsAt = t.game.phaseEndsAt;
    const before = t.lastSnapshot()!;
    const snapshots = t.screen.filter((m) => m.t === 'snapshot').length;

    t.game.setPaused(true, t.now());
    expect(t.last(a.id, 'phase')).toMatchObject({ phase: 'playing', paused: true });
    t.send(a.id, 'input', { x: 1, y: 0 });
    t.tick(30_000);
    expect(t.screen.filter((m) => m.t === 'snapshot').length).toBe(snapshots);

    t.game.setPaused(false, t.now());
    expect(t.game.phaseEndsAt).toBe(endsAt + 30_000);
    expect(t.last(a.id, 'phase')).toEqual({ phase: 'playing', endsAt: endsAt + 30_000, mode: 'deathmatch' });
    t.tick();
    const after = t.lastSnapshot()!;
    expect(after.timeLeft).toBeGreaterThan(before.timeLeft - 200); // the 30 s did not count
    expect(after.t).toBeGreaterThan(before.t + 30_000); // but `t` follows the server clock
    const moved = (snap: Snapshot) => snap.players.find((p) => p.id === a.id)!.x;
    expect(Math.abs(moved(after) - moved(before))).toBeLessThan(1); // one tick of movement, not 30 s
  });

  it('cannot pause outside a round', () => {
    const t = setup(3, ['deathmatch'], false);
    t.join('Ada');
    t.game.setPaused(true, t.now());
    expect(t.game.paused).toBe(false);
  });

  it('the lobby: pick a fighter, say ready, and the operator starts the round (vote skipped with one mode)', () => {
    const t = setup();
    const ada = t.join('Ada');
    expect(t.phone.filter((m) => m.to === ada.id).map((m) => m.t)).toEqual(['welcome', 'phase', 'lobbyState']);
    const bob = t.join('Bob');
    t.tick(2000);
    expect(t.game.phase).toBe('attract'); // nobody is ready

    const [first, second] = data.event.enabledCharacters;
    t.send(ada.id, 'ready', { ready: true }); // no fighter yet: ignored
    expect(ada.ready).toBe(false);
    t.send(ada.id, 'pickCharacter', { id: first! });
    t.send(ada.id, 'ready', { ready: true });
    expect(t.last(bob.id, 'lobbyState')).toEqual({ ready: false, taken: [first] });
    t.tick(2000);
    expect(t.game.phase).toBe('attract'); // one ready player is not enough for Deathmatch

    t.send(bob.id, 'pickCharacter', { id: second! });
    t.send(bob.id, 'ready', { ready: true });
    const lobby = t.screen.findLast((m) => m.t === 'lobby')?.d as ServerToScreen['lobby'];
    expect(lobby.players).toMatchObject([
      { id: ada.id, character: first, ready: true },
      { id: bob.id, character: second, ready: true },
    ]);
    t.tick();
    expect(t.game.phase).toBe('playing');
    expect(t.game.mode).toBe('deathmatch');
    expect(t.game.world?.fighters.size).toBe(2);
    expect(ada.color).not.toBe(bob.color);
  });

  it('a fighter belongs to one person; changing it takes back the ready', () => {
    const t = setup(3, ['deathmatch'], false);
    const ada = t.join('Ada');
    const bob = t.join('Bob');
    const [first, second, third] = data.event.enabledCharacters;
    t.send(ada.id, 'pickCharacter', { id: first! });
    t.send(bob.id, 'pickCharacter', { id: first! }); // taken: refused
    expect(bob.character).toBeUndefined();
    expect(t.last(bob.id, 'lobbyState')?.taken).toEqual([first]);

    t.send(bob.id, 'pickCharacter', { id: second! });
    t.send(bob.id, 'ready', { ready: true });
    expect(bob.ready).toBe(true);
    t.send(bob.id, 'pickCharacter', { id: third! }); // changed their mind
    expect(bob.character).toBe(third);
    expect(bob.ready).toBe(false);
    expect(t.last(ada.id, 'lobbyState')).toEqual({ character: first, ready: false, taken: [third] }); // `second` is free again
    t.send(bob.id, 'ready', { ready: true });
    t.send(bob.id, 'ready', { ready: false });
    expect(bob.ready).toBe(false);
  });

  it('plays with the ready ones; whoever is not ready waits in the queue', () => {
    const t = setup(3, ['production_bug', 'deathmatch']);
    const ada = t.enter('Ada');
    const bob = t.enter('Bob');
    const cy = t.join('Cy'); // looks at the fighters, never says ready
    t.game.champion = { memberId: cy.id, name: cy.name, reigns: 0 }; // a champion who is not ready is no Bug
    t.tick();
    expect(t.game.phase).toBe('playing');
    expect(t.game.mode).toBe('deathmatch');
    expect(t.game.world?.fighters.size).toBe(2);
    expect([ada.playing, bob.playing, cy.playing]).toEqual([true, true, false]);
    expect(t.last(cy.id, 'queue')).toEqual({ position: 1, startsAt: 0 });
  });

  it('starts as soon as everyone picked, without waiting for the timer', () => {
    const t = setup();
    t.startRound();
    expect(t.game.phase).toBe('playing');
    expect(t.game.phaseEndsAt - t.now()).toBeGreaterThan(roundSeconds * 1000 - 200);
  });

  it('tells the screen everything it needs on connect', () => {
    const t = setup();
    t.join('Ada');
    const state = t.game.screenState();
    expect(state.map(([event]) => event)).toEqual(['config', 'phase', 'lobby']);
    expect(state[0]?.[1]).toEqual({ eventName: data.event.eventName, joinUrl: 'http://booth', arena: data.event.arena.name });
    expect(state[2]?.[1]).toMatchObject({ players: [{ id: 'p1', name: 'Ada' }] });
  });
});

describe('a full round with two bots', () => {
  it('plays 120 s of deathmatch, ends with results, and a rematch starts when both ask for it', () => {
    const t = setup();
    const { a, b } = t.startRound();
    const me = new Map<string, MePayload>();
    let ticks = 0;

    while (t.game.phase === 'playing') {
      t.tick();
      ticks += 1;
      const snapshot = t.lastSnapshot();
      if (!snapshot) continue;
      for (const [self, other] of [[a, b], [b, a]] as const) {
        const latest = t.last(self.id, 'me');
        if (latest) me.set(self.id, latest);
        const mine = snapshot.players.find((p) => p.id === self.id);
        const theirs = snapshot.players.find((p) => p.id === other.id);
        if (!mine || !theirs) continue;
        // Bot: walk toward the enemy but keep 3 m away, draw when empty, tap FIRE twice a second.
        const dx = theirs.x - mine.x;
        const dz = theirs.z - mine.z;
        const distance = Math.hypot(dx, dz) || 1;
        const forward = distance > 3 ? 1 : 0.01;
        t.send(self.id, 'input', { x: (dx / distance) * forward, y: (dz / distance) * forward });
        if (ticks % 12 === 0 && (me.get(self.id)?.loaded.length ?? 0) === 0) {
          t.send(self.id, 'draw', { glyph: GLYPH, localScore: 60 + ((ticks * 7) % 41) });
        }
        if (ticks % 10 === 5) {
          t.send(self.id, 'fireDown', {});
          t.send(self.id, 'fireUp', {});
        }
      }
    }

    // The round ran for its full length at 20 Hz.
    expect(ticks).toBe((roundSeconds * 1000) / TICK_MS);
    const snapshots = t.screen.filter((m) => m.t === 'snapshot');
    expect(snapshots.length).toBe(ticks);
    expect((snapshots[0]?.d as Snapshot).timeLeft).toBeGreaterThan((roundSeconds - 1) * 1000);
    expect((snapshots.at(-1)?.d as Snapshot).timeLeft).toBe(0);

    // Things actually happened.
    const fx = t.screen.filter((m) => m.t === 'fx').map((m) => (m.d as { type: string }).type);
    expect(fx.filter((type) => type === 'hit').length).toBeGreaterThan(10);
    expect(fx).toContain('ko');
    expect(t.screen.filter((m) => m.t === 'glyph').length).toBeGreaterThan(10);
    expect(t.phone.filter((m) => m.t === 'drawResult').length).toBeGreaterThan(10);
    // `me` is throttled to 10/s per phone.
    expect(t.phone.filter((m) => m.t === 'me' && m.to === a.id).length).toBeLessThanOrEqual(ticks / 2);

    // Results for the screen and for each phone.
    expect(t.game.phase).toBe('results');
    const ranking = (t.screen.findLast((m) => m.t === 'roundEnd')?.d as ServerToScreen['roundEnd']).ranking;
    expect(ranking.map((r) => r.id).sort()).toEqual([a.id, b.id]);
    expect(ranking[0]!.kos).toBeGreaterThanOrEqual(ranking[1]!.kos);
    expect(ranking[0]!.kos + ranking[1]!.kos).toBeGreaterThan(0);
    const winner = t.last(ranking[0]!.id, 'roundEnd')!;
    expect(winner).toMatchObject({ rank: 1, kos: ranking[0]!.kos });
    expect(winner.bestScore).toBeGreaterThanOrEqual(60);
    expect(winner.tip).toMatch(/ \/ /); // "Win shortcut / Mac shortcut"
    expect(t.last(ranking[1]!.id, 'roundEnd')?.rank).toBe(2);

    // The results wait. A rematch needs both players: same mode, same fighters, straight into the fight.
    const fighters = [a.character, b.character];
    t.tick(timings.resultsMs + timings.tipMs + 1000);
    expect(t.game.phase).toBe('results');
    t.send(a.id, 'playAgain', {});
    t.tick();
    expect(t.game.phase).toBe('results');
    expect(t.last(b.id, 'rematch')).toEqual({ again: false, count: 1, of: 2 });
    t.send(b.id, 'playAgain', {});
    t.tick();
    expect(t.game.phase).toBe('playing');
    expect([a.character, b.character]).toEqual(fighters);
    expect(t.game.world?.fighters.size).toBe(2);
    t.tick(TICK_MS * 2);
    expect(t.lastSnapshot()?.players.every((p) => p.hp === p.maxHp)).toBe(true);
    expect(t.phases()).toEqual(['playing', 'results', 'playing']);
  });
});

describe('joining, leaving, coming back', () => {
  it('a token resumes the same player in the middle of a round', () => {
    const t = setup();
    const { a } = t.startRound();
    t.send(a.id, 'draw', { glyph: GLYPH, localScore: 90 });
    t.game.leave(a.id, t.now());
    t.tick(5000); // phone locked for 5 s
    expect(t.game.world?.fighter(a.id)).toBeDefined();

    const before = t.phone.length;
    const back = t.join('Ada', a.token);
    expect(back).toBe(a);
    t.tick(100);
    const sent = t.phone.slice(before).filter((m) => m.to === a.id);
    expect(sent.map((m) => m.t).slice(0, 2)).toEqual(['welcome', 'phase']);
    expect(sent.find((m) => m.t === 'welcome')?.d).toMatchObject({ id: a.id, token: a.token, color: a.color });
    const me = sent.find((m) => m.t === 'me')?.d as MePayload;
    expect(me.loaded).toHaveLength(1); // still holding the attack drawn before the drop
  });

  it('removes a player who stays away longer than the grace period', () => {
    const t = setup();
    const { a, b } = t.startRound();
    t.game.leave(a.id, t.now());
    t.tick(DISCONNECT_GRACE_MS - 1000);
    expect(t.game.members.has(a.id)).toBe(true);
    t.tick(2000);
    expect(t.game.members.has(a.id)).toBe(false);
    expect(t.game.world?.fighter(a.id)).toBeUndefined();
    expect(t.game.world?.fighter(b.id)).toBeDefined();
    const lobby = t.screen.findLast((m) => m.t === 'lobby')?.d as ServerToScreen['lobby'];
    expect(lobby.players.map((p) => p.id)).toEqual([b.id]);
    // The old token is gone: joining with it makes a new player.
    expect(t.join('Ada', a.token).id).not.toBe(a.id);
  });

  it('a late joiner picks a free character and spawns shielded', () => {
    const t = setup();
    const { a, b } = t.startRound();
    t.tick(3000);
    const cy = t.join('Cy');
    const offer = t.last(cy.id, 'offer')!.characters;
    expect(offer.length).toBeGreaterThan(0);
    expect(offer).not.toContain(a.character);
    expect(offer).not.toContain(b.character);
    t.send(cy.id, 'pickCharacter', { id: offer[0]! });
    t.tick();
    expect(t.lastSnapshot()?.players.find((p) => p.id === cy.id)).toMatchObject({ character: offer[0], state: 'shielded' });
  });

  it('a late joiner who does not pick gets a character automatically', () => {
    const t = setup();
    t.startRound();
    const cy = t.join('Cy');
    t.tick(timings.pickMs + 100);
    expect(cy.character).toBeDefined();
    expect(t.game.world?.fighter(cy.id)).toBeDefined();
  });

  it('queues whoever does not fit in the round', () => {
    const t = setup();
    const members = Array.from({ length: capacity + 1 }, (_, i) => t.enter(`P${i + 1}`));
    t.tick();
    expect(t.game.world?.fighters.size).toBe(capacity);
    expect(members.slice(0, capacity).every((m) => m.playing)).toBe(true);
    expect(members.at(-1)?.playing).toBe(false);
    expect(t.last(members.at(-1)!.id, 'queue')).toEqual({ position: 1, startsAt: 0 });
    const late = t.join('Late');
    expect(late.playing).toBe(false);
    expect(t.last(late.id, 'queue')).toMatchObject({ position: 2 });
  });

  it('a rematch counts only the players still here; too few of them means back to the lobby', () => {
    const t = setup();
    const { a, b } = t.startRound();
    t.tick(roundSeconds * 1000 + 500);
    expect(t.game.phase).toBe('results');
    t.game.leave(a.id, t.now());
    t.send(b.id, 'playAgain', {});
    t.tick();
    expect(t.game.phase).toBe('attract'); // Bob alone cannot play Deathmatch
    expect(t.game.world).toBeNull();
    expect(b.ready).toBe(false);
  });

  it('the operator can send everybody back to the lobby in the middle of a round', () => {
    const t = setup(3, ['deathmatch'], false);
    const a = t.enter('Ada');
    t.enter('Bob');
    t.game.start(t.now());
    t.tick(1000);
    t.game.toLobby(t.now());
    expect(t.game.phase).toBe('attract');
    expect(t.game.world).toBeNull();
    expect(t.last(a.id, 'lobbyState')).toMatchObject({ character: a.character, ready: false });
  });

  it('ignores game input outside a round and from unknown players', () => {
    const t = setup();
    const ada = t.join('Ada');
    t.send(ada.id, 'draw', { glyph: GLYPH, localScore: 90 });
    t.send(ada.id, 'fireDown', {});
    t.send(ada.id, 'fireUp', { angle: 1 });
    t.send(ada.id, 'input', { x: 1, y: 0 });
    t.send(ada.id, 'vote', { mode: 'deathmatch' });
    t.send('p999', 'input', { x: 1, y: 0 });
    t.tick(500);
    expect(t.phone.some((m) => m.t === 'drawResult')).toBe(false);
    expect(t.game.phase).toBe('attract');
  });
});

describe('modes, vote and queue (T8)', () => {
  /** Everyone joins, takes a fighter and says ready. */
  function joinAll(t: ReturnType<typeof setup>, names: string[]) {
    return names.map((name) => t.enter(name));
  }
  const roundMs = roundSeconds * 1000;

  it('offers the modes that can start and plays the one with the most votes', () => {
    const t = setup(3, ['deathmatch', 'bug_swarm']);
    const [a, b] = joinAll(t, ['Ada', 'Bob']);
    if (!a || !b) throw new Error('members');
    t.tick();
    expect(t.game.phase).toBe('vote');
    expect(t.last(a.id, 'voteStart')?.modes.slice().sort()).toEqual(['bug_swarm', 'deathmatch']);
    t.send(a.id, 'vote', { mode: 'bug_swarm' });
    t.send(b.id, 'vote', { mode: 'bug_swarm' });
    t.tick(timings.voteMs + TICK_MS * 2);
    expect(t.game.mode).toBe('bug_swarm');
    expect(t.game.phase).toBe('playing');
    const snapshot = t.lastSnapshot();
    expect(snapshot?.players.map((p) => p.team)).toEqual([0, 0]);
    expect(snapshot?.enemies?.length).toBeGreaterThan(0);
  });

  it('one person alone can play Bug Swarm, and a second one joins the same team late', () => {
    const t = setup(3, ['bug_swarm']);
    t.enter('Ada');
    t.tick(TICK_MS * 2);
    expect(t.game.phase).toBe('playing');
    const bob = t.join('Bob');
    const offer = t.last(bob.id, 'offer')?.characters ?? [];
    expect(offer.length).toBeGreaterThan(0);
    t.send(bob.id, 'pickCharacter', { id: offer[0]! });
    t.tick(TICK_MS * 2);
    expect(t.lastSnapshot()?.players.map((p) => p.team)).toEqual([0, 0]);
  });

  it('Bug Swarm has no timer: the round ends only when everyone is knocked out at once', () => {
    const t = setup(3, ['bug_swarm']);
    const ada = t.enter('Ada');
    const bob = t.enter('Bob');
    t.tick(TICK_MS * 2);
    expect(t.game.phase).toBe('playing');
    expect(t.game.phaseEndsAt).toBe(0);
    expect(t.screen.findLast((m) => m.t === 'phase')?.d).toMatchObject({ phase: 'playing', endsAt: 0 });
    const world = t.game.world;
    if (!world) throw new Error('no world');
    const fighters = [ada, bob].map((member) => world.fighter(member.id)!);
    // Far past a normal round, kept alive: still playing, and the clock counts up.
    for (let elapsed = 0; elapsed < roundMs * 2; elapsed += 1000) {
      for (const fighter of fighters) fighter.shieldUntil = Infinity;
      t.tick(1000);
    }
    expect(t.game.phase).toBe('playing');
    expect(t.lastSnapshot()?.timeLeft).toBeGreaterThanOrEqual(roundMs * 2);

    const knockOut = (index: number): void => {
      const fighter = fighters[index]!;
      fighter.shieldUntil = 0;
      world.damage(fighter, 99999, 'nobody', false);
    };
    knockOut(0);
    t.tick();
    expect(t.game.phase).toBe('playing'); // Bob still stands
    knockOut(1);
    t.tick();
    expect(t.game.phase).toBe('results');
    const end = t.screen.findLast((m) => m.t === 'roundEnd')?.d as ServerToScreen['roundEnd'];
    expect(end.teams).toHaveLength(1);
    expect(end.ranking).toHaveLength(2);
  });

  it('Merge Conflict splits four players two against two and reports the teams', () => {
    const t = setup(3, ['merge_conflict']);
    joinAll(t, ['A', 'B', 'C', 'D']);
    t.tick(TICK_MS * 2);
    expect(t.game.phase).toBe('playing');
    const teams = t.lastSnapshot()?.players.map((p) => p.team) ?? [];
    expect(teams.filter((team) => team === 0)).toHaveLength(2);
    expect(teams.filter((team) => team === 1)).toHaveLength(2);
    t.tick(roundMs);
    const end = t.screen.findLast((m) => m.t === 'roundEnd')?.d as ServerToScreen['roundEnd'];
    expect(end.teams?.map((row) => row.team).sort()).toEqual([0, 1]);
    expect(end.ranking.every((entry) => entry.team === 0 || entry.team === 1)).toBe(true);
  });

  it('Production Bug needs a champion; the winner of a round becomes one', () => {
    const t = setup(3, ['production_bug']);
    joinAll(t, ['A', 'B', 'C']);
    t.tick(1000);
    expect(t.game.phase).toBe('attract'); // nobody has won anything yet

    const d = setup(3, ['deathmatch']);
    const { a } = d.startRound();
    const fighter = d.game.world?.fighter(a.id);
    if (!fighter) throw new Error('no fighter');
    fighter.kos = 3;
    d.tick(roundMs + TICK_MS);
    expect(d.game.champion).toMatchObject({ memberId: a.id, reigns: 0 });
  });

  it('the Bug is big, a late player waits, and three reigns lead to the Hall of Fame', () => {
    const t = setup(3, ['production_bug']);
    const [a, b, c] = joinAll(t, ['Ada', 'Bob', 'Cy']);
    if (!a || !b || !c) throw new Error('members');
    t.game.champion = { memberId: a.id, name: a.name, reigns: 0 };
    const { maxReigns = 0, bugScale } = data.modes.production_bug.params;

    for (let reign = 1; reign <= maxReigns; reign += 1) {
      // The first round is the operator's start, the next ones are rematches.
      if (reign > 1) for (const member of [a, b, c]) t.send(member.id, 'playAgain', {});
      t.tick(TICK_MS * 2);
      expect(t.game.phase).toBe('playing');
      expect(t.lastSnapshot()?.players.find((p) => p.id === a.id)?.scale).toBe(bugScale);
      if (reign === 1) {
        const late = t.join('Late');
        expect(t.last(late.id, 'offer')).toBeUndefined(); // no late join in this mode
        expect(t.last(late.id, 'queue')?.position).toBe(1);
      }
      t.tick(roundMs); // nobody shoots, so the Bug survives
      const end = t.screen.findLast((m) => m.t === 'roundEnd')?.d as ServerToScreen['roundEnd'];
      expect(end.teams?.[0]?.team).toBe(end.ranking.find((entry) => entry.id === a.id)?.team);
      expect(end.ranking[0]?.id).toBe(a.id);
      if (reign < maxReigns) expect(t.game.champion).toMatchObject({ memberId: a.id, reigns: reign });
      expect(t.game.phase).toBe('results');
    }
    expect(t.game.hallOfFame).toEqual([{ name: 'Ada', reigns: maxReigns }]);
    expect(t.game.champion).toBeUndefined();
    t.send(b.id, 'toLobby', {});
    for (const member of [a, b, c]) t.send(member.id, 'ready', { ready: true });
    t.tick(1000);
    expect(t.game.phase).toBe('attract'); // no Bug, and this event allows nothing else
  });

  it('hunters end the round early by taking all the lives of the Bug', () => {
    const t = setup(3, ['production_bug']);
    const [a, b] = joinAll(t, ['Ada', 'Bob', 'Cy']);
    if (!a || !b) throw new Error('members');
    t.game.champion = { memberId: a.id, name: a.name, reigns: 0 };
    t.tick(TICK_MS * 2);
    const bug = t.game.world?.fighter(a.id);
    if (!bug) throw new Error('no bug');
    bug.deaths = data.modes.production_bug.params.bugLives ?? 0;
    t.tick();
    expect(t.game.phase).toBe('results');
    const end = t.screen.findLast((m) => m.t === 'roundEnd')?.d as ServerToScreen['roundEnd'];
    expect(end.ranking.at(-1)?.id).toBe(a.id);
    expect(t.game.champion?.memberId).not.toBe(a.id);
  });

  it('whoever waited in the queue plays first in the next round', () => {
    const t = setup(3, ['deathmatch']);
    const names = Array.from({ length: capacity + 1 }, (_, i) => `P${i + 1}`);
    const members = joinAll(t, names);
    const [first] = members;
    const waiting = members.at(-1);
    if (!first || !waiting) throw new Error('members');
    t.tick(TICK_MS * 2);
    expect(t.game.phase).toBe('playing');
    expect(t.last(waiting.id, 'queue')).toEqual({ position: 1, startsAt: 0 });
    expect(waiting.playing).toBe(false);

    t.tick(roundMs + TICK_MS * 2);
    expect(t.game.phase).toBe('results');
    t.send(first.id, 'toLobby', {}); // so the one who waited can swap in
    for (const member of members) t.send(member.id, 'ready', { ready: true });
    t.tick(TICK_MS * 2); // the operator starts the next round
    expect(t.game.phase).toBe('playing');
    expect(waiting.playing).toBe(true);
    expect(members.filter((member) => member.playing)).toHaveLength(names.length - 1);
    const left = members.find((member) => !member.playing);
    expect(left && t.last(left.id, 'queue')?.position).toBe(1);
  });

  it('a place that opens during a late-join round goes to the queue', () => {
    const t = setup(3, ['deathmatch']);
    const names = Array.from({ length: capacity + 1 }, (_, i) => `P${i + 1}`);
    const members = joinAll(t, names);
    const [first] = members;
    const waiting = members.at(-1);
    if (!first || !waiting) throw new Error('members');
    t.tick(TICK_MS * 2);
    t.game.leave(first.id, t.now());
    t.tick(DISCONNECT_GRACE_MS + TICK_MS);
    expect(waiting.playing).toBe(true);
    expect(t.game.world?.fighter(waiting.id)?.character.id).toBe(waiting.character); // with the fighter from the lobby
  });
});
