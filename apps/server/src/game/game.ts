import { randomUUID } from 'node:crypto';
import {
  DISCONNECT_GRACE_MS,
  MODE_IDS,
  TICK_RATE_HZ,
  type CharacterId,
  type GameData,
  type LobbyPlayer,
  type Mode,
  type ModeId,
  type Phase,
  type PhasePayload,
  type PhoneToServer,
  type RankingEntry,
  type ServerToPhone,
  type ServerToScreen,
} from '@sb/shared';
import { trustPhoneScorer, type Scorer } from '../scorer';
import { PLAYER_COLORS } from './colors';
import { pick, shuffle } from './math';
import { createMode, isEndless, type ModeRules } from './modes';
import { World } from './world';

/** Modes this server can run. */
export const IMPLEMENTED_MODES: readonly ModeId[] = ['deathmatch', 'production_bug', 'merge_conflict', 'bug_swarm'];

export const TICK_MS = 1000 / TICK_RATE_HZ;
/** After a stall (laptop lid, debugger) skip ahead instead of simulating the whole gap. */
const MAX_CATCH_UP_STEPS = 5;
const OFFER_SIZE = 3;

/** How the game talks to the outside. The binder maps member ids to sockets. */
export interface Outbox {
  toPhone<K extends keyof ServerToPhone>(memberId: string, event: K, data: ServerToPhone[K]): void;
  toScreens<K extends keyof ServerToScreen>(event: K, data: ServerToScreen[K]): void;
}

export interface GameOptions {
  data: GameData;
  out: Outbox;
  joinUrl: () => string;
  rng?: () => number;
  scorer?: Scorer;
}

/** A person at the booth: survives rounds and reconnects (by token). */
export interface Member {
  id: string;
  token: string;
  name: string;
  color: string;
  /** Join order, for who plays first and queue positions. */
  order: number;
  connected: boolean;
  disconnectedAt: number;
  /** Part of the current match (picking or fighting). */
  playing: boolean;
  character?: CharacterId;
  offer?: CharacterId[];
  offerEndsAt: number;
  vote?: ModeId;
  /** Server ms since this member has been waiting for a place (0 = not waiting). Longest wait plays first. */
  queuedSince: number;
  /** Last `me` sent, to send only on change. */
  lastMe: string;
}

/** Last round's winner. Production Bug makes them the Bug, at most `maxReigns` rounds in a row. */
export interface Champion {
  memberId: string;
  name: string;
  /** Rounds won as the Bug. */
  reigns: number;
}

type PhoneHandlers = { [K in keyof PhoneToServer]: (member: Member, data: PhoneToServer[K]) => void };

/**
 * Phases and people: attract -> vote -> pick -> playing -> results -> tip -> loop.
 * Owns the `World` while a round runs. No sockets and no timers: `tick(now)` drives everything,
 * so a whole round can run in a unit test.
 */
export class Game {
  phase: Phase = 'attract';
  /** Server ms. 0 = the phase has no time limit (a round of an endless mode). */
  phaseEndsAt = 0;
  mode: ModeId | undefined;
  world: World | null = null;
  readonly members = new Map<string, Member>();
  champion: Champion | undefined;
  /** Bugs that reigned the maximum number of rounds, oldest first (T15 shows the wall, T9 persists it). */
  readonly hallOfFame: { name: string; reigns: number }[] = [];

  private readonly data: GameData;
  private readonly out: Outbox;
  private readonly joinUrl: () => string;
  private readonly rng: () => number;
  private readonly scorer: Scorer;
  private readonly byToken = new Map<string, Member>();
  private now = 0;
  private simTime = 0;
  private roundStartedAt = 0;
  private nextMember = 1;
  private voteOptions: ModeId[] = [];
  private meTurn = false;
  private rules: ModeRules | null = null;

  private readonly handlers: PhoneHandlers = {
    join: () => undefined, // handled by join()
    pickCharacter: (member, { id }) => this.onPick(member, id),
    vote: (member, { mode }) => this.onVote(member, mode),
    input: (member, { x, y }) => this.world?.setInput(member.id, x, y),
    draw: (member, { glyph, localScore }) => this.onDraw(member, glyph, localScore),
    fireDown: (member) => this.world?.fireDown(member.id),
    aim: (member, { angle }) => this.world?.aim(member.id, angle),
    fireUp: (member, { angle }) => this.world?.fireUp(member.id, angle),
    practiceDraw: (member, { glyph }) => this.onPracticeDraw(member, glyph),
  };

  constructor(options: GameOptions) {
    this.data = options.data;
    this.out = options.out;
    this.joinUrl = options.joinUrl;
    this.rng = options.rng ?? Math.random;
    this.scorer = options.scorer ?? trustPhoneScorer;
  }

  // --- people ---------------------------------------------------------------

  /**
   * A phone said `join`. With a known token it resumes that player. `bind` runs before any
   * message is sent, so the caller can attach the socket to the member first.
   */
  join(payload: PhoneToServer['join'], now: number, bind: (memberId: string) => void): Member {
    this.now = now;
    let member = payload.token ? this.byToken.get(payload.token) : undefined;
    if (member) {
      if (payload.name) member.name = payload.name;
    } else {
      member = {
        id: `p${this.nextMember}`,
        token: randomUUID(),
        name: payload.name || `Player ${this.nextMember}`,
        color: this.freeColor(),
        order: this.nextMember,
        connected: false,
        disconnectedAt: 0,
        playing: false,
        offerEndsAt: 0,
        queuedSince: 0,
        lastMe: '',
      };
      this.nextMember += 1;
      this.members.set(member.id, member);
      this.byToken.set(member.token, member);
    }
    member.connected = true;
    member.lastMe = '';
    bind(member.id);

    this.out.toPhone(member.id, 'welcome', { id: member.id, token: member.token, color: member.color, serverTime: now });
    this.out.toPhone(member.id, 'phase', this.phasePayload());
    if (this.phase === 'vote') {
      this.out.toPhone(member.id, 'voteStart', { modes: this.voteOptions, endsAt: this.phaseEndsAt });
    }
    if (member.offer) this.out.toPhone(member.id, 'offer', { characters: member.offer });
    else if (!member.playing) this.admit(member);
    this.sendLobby();
    return member;
  }

  /** The socket closed. The player stays for `DISCONNECT_GRACE_MS` so a locked phone can come back. */
  leave(memberId: string, now: number): void {
    const member = this.members.get(memberId);
    if (!member) return;
    member.connected = false;
    member.disconnectedAt = now;
    this.world?.setInput(memberId, 0, 0);
    this.world?.fireUp(memberId);
  }

  /** A validated phone message (see `@sb/shared/validate`). Anything out of place is ignored. */
  onPhone<K extends keyof PhoneToServer>(memberId: string, event: K, data: PhoneToServer[K], now: number): void {
    const member = this.members.get(memberId);
    if (!member) return;
    this.now = now;
    // The handler table is keyed by event, so this pairing is sound; TS cannot see it through the generic.
    (this.handlers[event] as (member: Member, data: PhoneToServer[K]) => void)(member, data);
  }

  /** What a screen needs right after it connects. */
  screenState(): { [K in keyof ServerToScreen]: [K, ServerToScreen[K]] }[keyof ServerToScreen][] {
    const { event } = this.data;
    return [
      ['config', { eventName: event.eventName, joinUrl: this.joinUrl(), arena: event.arena.name }],
      ['phase', this.phasePayload()],
      ['lobby', this.lobby()],
    ];
  }

  private freeColor(): string {
    const used = new Set([...this.members.values()].map((member) => member.color));
    return (
      PLAYER_COLORS.find((color) => !used.has(color)) ??
      (PLAYER_COLORS[this.members.size % PLAYER_COLORS.length] as string)
    );
  }

  /** Connected members, first come first. */
  private ready(): Member[] {
    return [...this.members.values()].filter((member) => member.connected).sort((a, b) => a.order - b.order);
  }

  private players(): Member[] {
    return [...this.members.values()].filter((member) => member.playing);
  }

  private prune(): void {
    let changed = false;
    for (const member of this.members.values()) {
      if (member.connected || this.now - member.disconnectedAt < DISCONNECT_GRACE_MS) continue;
      this.members.delete(member.id);
      this.byToken.delete(member.token);
      this.world?.removeFighter(member.id);
      if (this.champion?.memberId === member.id) this.champion = undefined;
      changed = true;
    }
    if (!changed) return;
    this.sendLobby();
    this.admitWaiting(); // a place may have opened
  }

  // --- phases ---------------------------------------------------------------

  tick(now: number): void {
    this.now = now;
    this.prune();
    switch (this.phase) {
      case 'attract':
        if (this.availableModes().length > 0) this.startVote();
        break;
      case 'vote':
        if (now >= this.phaseEndsAt) this.finishVote();
        break;
      case 'pick':
        if (now >= this.phaseEndsAt || this.players().every((member) => member.character)) this.finishPick();
        break;
      case 'playing':
        this.tickRound();
        break;
      case 'results':
        if (now >= this.phaseEndsAt) this.enter('tip', this.data.event.timings.tipMs);
        break;
      case 'tip':
        if (now >= this.phaseEndsAt) this.nextRound();
        break;
    }
  }

  private phasePayload(): PhasePayload {
    return { phase: this.phase, endsAt: this.phaseEndsAt, ...(this.mode ? { mode: this.mode } : {}) };
  }

  /** `durationMs` null = no time limit: the phase ends when something else says so. */
  private enter(phase: Phase, durationMs: number | null): void {
    this.phase = phase;
    this.phaseEndsAt = durationMs === null ? 0 : this.now + durationMs;
    const payload = this.phasePayload();
    for (const member of this.ready()) this.out.toPhone(member.id, 'phase', payload);
    this.out.toScreens('phase', payload);
  }

  /** Enabled modes this server implements and that can start with the people here right now. */
  private availableModes(): ModeId[] {
    const count = this.ready().length;
    return this.data.event.enabledModes.filter(
      (id) =>
        IMPLEMENTED_MODES.includes(id) &&
        count >= this.data.modes[id].minPlayers &&
        (id !== 'production_bug' || this.bugCandidate() !== undefined),
    );
  }

  /** The champion, if they are still here to be the Bug. */
  private bugCandidate(): Member | undefined {
    const member = this.champion ? this.members.get(this.champion.memberId) : undefined;
    return member?.connected ? member : undefined;
  }

  private modeConfig(): Mode | undefined {
    return this.mode ? this.data.modes[this.mode] : undefined;
  }

  private startVote(): void {
    this.voteOptions = shuffle(this.availableModes(), this.rng).slice(0, OFFER_SIZE);
    for (const member of this.members.values()) member.vote = undefined;
    const only = this.voteOptions[0];
    if (this.voteOptions.length === 1 && only) {
      this.mode = only; // nothing to choose: skip the vote
      this.startPick();
      return;
    }
    this.mode = undefined;
    this.enter('vote', this.data.event.timings.voteMs);
    for (const member of this.ready()) {
      this.out.toPhone(member.id, 'voteStart', { modes: this.voteOptions, endsAt: this.phaseEndsAt });
    }
    this.sendLobby();
  }

  private onVote(member: Member, mode: ModeId): void {
    if (this.phase !== 'vote' || !this.voteOptions.includes(mode)) return;
    member.vote = mode;
    this.sendLobby();
  }

  private finishVote(): void {
    const counts = this.voteCounts();
    const top = Math.max(...this.voteOptions.map((id) => counts[id]));
    const winners = this.voteOptions.filter((id) => counts[id] === top); // ties: random
    this.mode = pick(winners, this.rng) ?? this.voteOptions[0];
    this.startPick();
  }

  private voteCounts(): Record<ModeId, number> {
    const counts = Object.fromEntries(MODE_IDS.map((id) => [id, 0])) as Record<ModeId, number>;
    for (const member of this.members.values()) if (member.vote) counts[member.vote] += 1;
    return counts;
  }

  /** Places in a round: the event's and the mode's limit, and one character each. */
  private capacity(): number {
    const { maxPlayers, enabledCharacters } = this.data.event;
    return Math.min(maxPlayers, this.modeConfig()?.maxPlayers ?? 0, enabledCharacters.length);
  }

  private startPick(): void {
    for (const member of this.members.values()) {
      member.playing = false;
      member.character = undefined;
      member.offer = undefined;
    }
    this.enter('pick', this.data.event.timings.pickMs);
    // The Bug must be in its own round; then whoever waited longest, then first come first.
    const bug = this.mode === 'production_bug' ? this.bugCandidate() : undefined;
    const line = this.ready().sort(
      (a, b) =>
        Number(b === bug) - Number(a === bug) ||
        (a.queuedSince || Infinity) - (b.queuedSince || Infinity) ||
        a.order - b.order,
    );
    for (const member of line) this.admit(member);
    this.sendLobby();
  }

  /** Give free places to the people in the queue, longest wait first. */
  private admitWaiting(): void {
    const waiting = this.ready()
      .filter((member) => !member.playing)
      .sort((a, b) => (a.queuedSince || Infinity) - (b.queuedSince || Infinity) || a.order - b.order);
    for (const member of waiting) this.admit(member);
  }

  /**
   * Let a member into the current match if there is room (pick phase, or a late join while
   * playing when the mode allows it). Otherwise tell them where they are in the queue.
   */
  private admit(member: Member): void {
    const mode = this.modeConfig();
    if (!mode || (this.phase !== 'pick' && this.phase !== 'playing')) return; // between rounds: the next pick is near
    const open = this.phase === 'pick' || mode.lateJoin;
    if (!open || this.players().length >= this.capacity() || this.freeCharacters().length === 0) {
      this.sendQueue(member);
      return;
    }
    member.playing = true;
    member.queuedSince = 0;
    this.offerTo(member);
  }

  private freeCharacters(): CharacterId[] {
    const taken = new Set(this.players().map((member) => member.character));
    return this.data.event.enabledCharacters.filter((id) => !taken.has(id));
  }

  private offerTo(member: Member): void {
    member.offer = shuffle(this.freeCharacters(), this.rng).slice(0, OFFER_SIZE);
    member.offerEndsAt = this.phase === 'pick' ? this.phaseEndsAt : this.now + this.data.event.timings.pickMs;
    this.out.toPhone(member.id, 'offer', { characters: member.offer });
  }

  private onPick(member: Member, id: CharacterId): void {
    if (!member.playing || member.character || !member.offer?.includes(id)) return;
    if (!this.freeCharacters().includes(id)) {
      this.offerTo(member); // someone was faster: offer again from what is left
      return;
    }
    this.assign(member, id);
  }

  private assign(member: Member, id: CharacterId): void {
    member.character = id;
    member.offer = undefined;
    this.sendLobby();
    if (this.phase === 'playing') this.addFighter(member);
  }

  private autoPick(member: Member): void {
    const free = this.freeCharacters();
    const id = pick((member.offer ?? []).filter((c) => free.includes(c)), this.rng) ?? pick(free, this.rng);
    if (id) {
      this.assign(member, id);
      return;
    }
    member.playing = false; // nothing left to play
    member.offer = undefined;
    this.sendQueue(member);
  }

  private finishPick(): void {
    for (const member of this.players()) if (!member.character) this.autoPick(member);
    let mode = this.modeConfig();
    const players = this.players().filter((member) => member.connected);
    if (mode?.id === 'production_bug' && !players.some((member) => member.id === this.champion?.memberId)) {
      // The Bug walked away during the pick: play a plain free for all instead, if that is allowed.
      this.mode = this.data.event.enabledModes.includes('deathmatch') ? 'deathmatch' : undefined;
      mode = this.modeConfig();
    }
    if (!mode || players.length < mode.minPlayers) {
      this.reset(); // people walked away during the pick
      return;
    }
    this.rules = createMode({ data: this.data, mode, rng: this.rng, championId: this.champion?.memberId });
    this.world = new World({
      data: this.data,
      now: this.now,
      rng: this.rng,
      events: {
        fx: (payload) => this.out.toScreens('fx', payload),
        glyph: (payload) => this.out.toScreens('glyph', payload),
      },
    });
    this.simTime = this.now;
    for (const member of this.players()) this.addFighter(member);
    this.rules.start?.(this.world);
    this.roundStartedAt = this.now;
    this.enter('playing', isEndless(mode) ? null : this.data.event.roundSeconds * 1000);
    this.refreshQueue(); // the countdown changed
  }

  private addFighter(member: Member): void {
    if (!this.world || !this.rules || !member.character) return;
    const character = this.data.characters[member.character];
    this.world.addFighter({
      id: member.id,
      name: member.name,
      color: member.color,
      character,
      ...this.rules.enter(this.world, { id: member.id, color: member.color, character }),
    });
    member.lastMe = '';
  }

  private tickRound(): void {
    const world = this.world;
    if (!world) return;
    for (const member of this.players()) {
      if (member.offer && !member.character && this.now >= member.offerEndsAt) this.autoPick(member); // late joiner
    }

    let steps = 0;
    while (this.now - this.simTime >= TICK_MS && steps < MAX_CATCH_UP_STEPS) {
      this.rules?.step?.(world);
      world.step(TICK_MS);
      this.simTime += TICK_MS;
      steps += 1;
    }
    if (this.now - this.simTime >= TICK_MS) this.simTime = this.now; // too far behind: drop the gap
    world.now = this.simTime;

    if (steps > 0) {
      // No time limit: the clock counts up instead.
      const clock = this.phaseEndsAt > 0 ? this.phaseEndsAt - this.now : this.now - this.roundStartedAt;
      this.out.toScreens('snapshot', world.snapshot(clock));
      this.meTurn = !this.meTurn;
      if (this.meTurn) this.sendMe(); // every other tick = at most 10/s
    }
    const timeUp = this.phaseEndsAt > 0 && this.now >= this.phaseEndsAt;
    if (timeUp || world.players().length === 0 || this.rules?.finished?.(world)) this.endRound();
  }

  private sendMe(): void {
    if (!this.world) return;
    for (const fighter of this.world.fighters.values()) {
      const member = this.members.get(fighter.id);
      if (!member?.connected) continue;
      const me = this.world.me(fighter);
      const serialized = JSON.stringify(me);
      if (serialized === member.lastMe) continue;
      member.lastMe = serialized;
      this.out.toPhone(member.id, 'me', me);
    }
  }

  private onDraw(member: Member, glyph: PhoneToServer['draw']['glyph'], localScore: number): void {
    const fighter = this.phase === 'playing' ? this.world?.fighter(member.id) : undefined;
    if (!this.world || !fighter) return;
    const { scoring, difficulty } = this.data.event;
    const target = this.world.targetShape(fighter);
    const { score, fizzle } = this.scorer({
      glyph,
      target,
      shapes: [fighter.character.base, fighter.character.boost],
      fizzleBelow: scoring.difficulties[difficulty].fizzleBelow,
      otherShapeCap: scoring.otherShapeCap,
      ease: scoring.ease,
      localScore,
    });
    this.world.load(member.id, glyph, target, score, fizzle);
    this.out.toPhone(member.id, 'drawResult', { shape: target, score, fizzle });
  }

  /** Queue practice: scored, never loaded. T8 builds the full practice mode on top. */
  private onPracticeDraw(member: Member, glyph: PhoneToServer['practiceDraw']['glyph']): void {
    const characterId = member.character ?? this.data.event.enabledCharacters[0];
    if (!characterId) return;
    const character = this.data.characters[characterId];
    const { scoring, difficulty } = this.data.event;
    const { score } = this.scorer({
      glyph,
      target: character.base,
      shapes: [character.base, character.boost],
      fizzleBelow: scoring.difficulties[difficulty].fizzleBelow,
      otherShapeCap: scoring.otherShapeCap,
      ease: scoring.ease,
      localScore: 0,
    });
    this.out.toPhone(member.id, 'practiceResult', { shape: character.base, score });
  }

  private endRound(): void {
    const world = this.world;
    const result = world && this.rules ? this.rules.result(world) : { ranking: [] as RankingEntry[] };
    const { ranking } = result;
    this.crown(result.winnerId, result.bugWon);
    this.out.toScreens('roundEnd', { ranking, ...(result.teams ? { teams: result.teams } : {}) });
    ranking.forEach((entry, index) => {
      const fighter = world?.fighter(entry.id);
      this.out.toPhone(entry.id, 'roundEnd', {
        rank: index + 1,
        kos: entry.kos,
        bestScore: fighter?.bestScore ?? 0,
        tip: this.tipFor(entry.character),
      });
    });
    this.enter('results', this.data.event.timings.resultsMs);
  }

  /**
   * Who is the champion after this round. A Bug that survived keeps the crown and counts a reign; after
   * `maxReigns` it retires to the Hall of Fame so somebody else gets a turn.
   */
  private crown(winnerId: string | undefined, bugWon: boolean | undefined): void {
    const winner = winnerId ? this.members.get(winnerId) : undefined;
    if (bugWon && this.champion && winner?.id === this.champion.memberId) {
      this.champion.reigns += 1;
      this.champion.name = winner.name;
      if (this.champion.reigns >= (this.data.modes.production_bug.params.maxReigns ?? 1)) {
        this.hallOfFame.push({ name: this.champion.name, reigns: this.champion.reigns });
        this.champion = undefined;
      }
      return;
    }
    this.champion = winner ? { memberId: winner.id, name: winner.name, reigns: 0 } : undefined;
  }

  private tipFor(character: CharacterId): string {
    const tips = this.data.tips.filter((tip) => tip.kind === 'character' && tip.ref === character);
    const tip = pick(tips, this.rng);
    return tip ? `${tip.text} ${tip.win} / ${tip.mac}` : '';
  }

  private nextRound(): void {
    this.reset();
    if (this.availableModes().length > 0) this.startVote();
  }

  /** Back to the lobby: no round, nobody holds a character. Members stay. */
  private reset(): void {
    this.world = null;
    this.rules = null;
    this.mode = undefined;
    for (const member of this.members.values()) {
      member.playing = false;
      member.character = undefined;
      member.offer = undefined;
      member.lastMe = '';
    }
    this.enter('attract', 0);
    this.sendLobby();
  }

  // --- messages -------------------------------------------------------------

  private lobby(): ServerToScreen['lobby'] {
    const players = [...this.members.values()]
      .sort((a, b) => a.order - b.order)
      .map(({ id, name, color, character }): LobbyPlayer => ({ id, name, color, ...(character ? { character } : {}) }));
    return { players, ...(this.phase === 'vote' ? { votes: this.voteCounts() } : {}) };
  }

  private sendLobby(): void {
    this.out.toScreens('lobby', this.lobby());
  }

  /** Tell a member they are waiting: their place in the line and when the next pick should start. */
  private sendQueue(member: Member): void {
    if (member.queuedSince === 0) member.queuedSince = this.now;
    const waiting = this.ready()
      .filter((other) => !other.playing && other.queuedSince > 0)
      .sort((a, b) => a.queuedSince - b.queuedSince || a.order - b.order);
    const { timings, roundSeconds, enabledModes } = this.data.event;
    const roundEnd = this.phase === 'pick' ? this.phaseEndsAt + roundSeconds * 1000 : this.phaseEndsAt;
    const vote = enabledModes.length > 1 ? timings.voteMs : 0;
    const mode = this.modeConfig();
    this.out.toPhone(member.id, 'queue', {
      position: waiting.indexOf(member) + 1,
      // Nobody knows when an endless round ends: 0 = no countdown.
      startsAt: mode && isEndless(mode) ? 0 : roundEnd + timings.resultsMs + timings.tipMs + vote,
    });
  }

  /** Positions and the countdown changed for everyone in the line. */
  private refreshQueue(): void {
    for (const member of this.ready()) if (!member.playing && member.queuedSince > 0) this.sendQueue(member);
  }
}
