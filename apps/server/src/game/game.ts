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
import {
  PLAYGROUND_DEFAULT_MODE,
  PLAYGROUND_DUMMY_BACK_MS,
  PLAYGROUND_DUMMY_SPOTS,
  isPlaygroundDummy,
  playgroundBug,
  playgroundDummy,
  type PlaygroundAction,
  type PlaygroundState,
} from './playground';
import { World } from './world';
import type { Fighter } from './types';

/** Modes this server can run. */
export const IMPLEMENTED_MODES: readonly ModeId[] = ['deathmatch', 'production_bug', 'merge_conflict', 'bug_swarm'];

export const TICK_MS = 1000 / TICK_RATE_HZ;
/** After a stall (laptop lid, debugger) skip ahead instead of simulating the whole gap. */
const MAX_CATCH_UP_STEPS = 5;
const OFFER_SIZE = 3;
/** Playground: bugs on the field at once, and how long a switched-on boost lasts. */
const PLAYGROUND_MAX_BUGS = 40;
const PLAYGROUND_BOOST_MS = 60 * 60 * 1000;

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
  /** Part of the current match (fighting, or looking at its results). */
  playing: boolean;
  /** The fighter chosen in the lobby. Kept between rounds, until they change it. */
  character?: CharacterId;
  /** Said "ready" in the lobby: plays the next round the operator starts. */
  ready: boolean;
  /** Asked for a rematch on the results screen. */
  again: boolean;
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

/** Phone events dropped while the round is paused. */
const PAUSED_ACTIONS: ReadonlySet<keyof PhoneToServer> = new Set(['draw', 'fireDown', 'aim', 'fireUp']);

type PhoneHandlers = { [K in keyof PhoneToServer]: (member: Member, data: PhoneToServer[K]) => void };

/**
 * Phases and people. The lobby (`attract`) is where everyone picks a fighter and says ready. Once everybody
 * here is ready (and some mode can start with them) a countdown runs (`timings.lobbyCountdownMs`, the attract
 * `endsAt`); at zero, or earlier on the operator's `start`, the ready ones go through vote -> playing -> results.
 * From the results the same people play again once they all ask for it, or anyone sends everybody back.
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
  /** Server ms when the operator paused the round, 0 = running. */
  private pausedAt = 0;
  /** Ms this round has spent paused: the world's clock runs this far behind the server clock. */
  private worldLag = 0;
  /** The round being played is the playground (dev): it never ends, see `playground()`. */
  playgroundOn = false;
  private nextPlaygroundBug = 1;
  /** Per dummy spot: the world time its dummy comes (back). Pushed forward for as long as the dummy stands. */
  private dummyBackAt: number[] = [];

  private readonly handlers: PhoneHandlers = {
    join: () => undefined, // handled by join()
    pickCharacter: (member, { id }) => this.onPick(member, id),
    ready: (member, { ready }) => this.onReady(member, ready),
    playAgain: (member) => this.onPlayAgain(member),
    toLobby: (member) => this.onToLobby(member),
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
        ready: false,
        again: false,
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
    else if (member.playing && this.phase === 'results') this.resendRoundEnd(member);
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
    // A paused round takes no actions (a shot fires the moment `fireUp` arrives). `input` only stores the stick.
    if (this.pausedAt > 0 && PAUSED_ACTIONS.has(event)) return;
    this.now = now;
    // The handler table is keyed by event, so this pairing is sound; TS cannot see it through the generic.
    (this.handlers[event] as (member: Member, data: PhoneToServer[K]) => void)(member, data);
  }

  /** The `config` event. Sent to a screen when it connects, and again to all screens when the join address changes. */
  config(): ServerToScreen['config'] {
    const { event } = this.data;
    return { eventName: event.eventName, joinUrl: this.joinUrl(), arena: event.arena.name };
  }

  /** What a screen needs right after it connects. */
  screenState(): { [K in keyof ServerToScreen]: [K, ServerToScreen[K]] }[keyof ServerToScreen][] {
    return [
      ['config', this.config()],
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
  private present(): Member[] {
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

  get paused(): boolean {
    return this.pausedAt > 0;
  }

  /**
   * The operator pressed start on the big screen: begin the vote (or the round, with one mode to choose from)
   * for the people who are ready. False = not in the lobby, or too few ready players for every mode.
   */
  start(now: number): boolean {
    this.now = now;
    if (this.phase !== 'attract' || this.availableModes().length === 0) return false;
    this.startVote();
    return true;
  }

  /**
   * The operator paused or resumed the round from the big screen. Only a running round can be paused.
   * While paused nothing moves; on resume every deadline is pushed back by the time spent paused.
   */
  setPaused(paused: boolean, now: number): void {
    if (paused === this.paused) return;
    if (paused) {
      if (this.phase !== 'playing') return;
      this.pausedAt = now;
    } else {
      const delta = Math.max(0, now - this.pausedAt);
      this.pausedAt = 0;
      this.now = now;
      if (this.phaseEndsAt > 0) this.phaseEndsAt += delta;
      this.simTime += delta;
      this.roundStartedAt += delta;
      this.worldLag += delta;
      for (const member of this.members.values()) {
        if (member.offerEndsAt > 0) member.offerEndsAt += delta;
        member.lastMe = ''; // `blindedUntil` / `boostUntil` moved with the clock
      }
    }
    this.sendPhase();
  }

  /** The operator sends everybody back to the lobby (ends a round that is running). */
  toLobby(now: number): void {
    this.now = now;
    if (this.phase !== 'attract') this.reset();
  }

  tick(now: number): void {
    if (this.pausedAt > 0) return;
    this.now = now;
    this.prune();
    switch (this.phase) {
      case 'attract':
        this.tickCountdown();
        break;
      case 'vote':
        if (now >= this.phaseEndsAt) this.finishVote();
        break;
      case 'playing':
        this.tickRound();
        break;
      case 'results': {
        // No timer: the players decide. Everyone still here asked for a rematch -> same mode, same fighters.
        const players = this.players().filter((member) => member.connected);
        if (players.length === 0) this.reset();
        else if (players.every((member) => member.again)) this.beginRound(players);
        break;
      }
      case 'pick': // phases of the old flow: nothing enters them any more
      case 'tip':
        this.reset();
        break;
    }
  }

  private phasePayload(): PhasePayload {
    return {
      phase: this.phase,
      endsAt: this.phaseEndsAt,
      ...(this.mode ? { mode: this.mode } : {}),
      ...(this.pausedAt > 0 ? { paused: true as const } : {}),
    };
  }

  private sendPhase(): void {
    const payload = this.phasePayload();
    for (const member of this.present()) this.out.toPhone(member.id, 'phase', payload);
    this.out.toScreens('phase', payload);
  }

  /** `durationMs` null = no time limit: the phase ends when something else says so. */
  private enter(phase: Phase, durationMs: number | null): void {
    this.phase = phase;
    this.phaseEndsAt = durationMs === null ? 0 : this.now + durationMs;
    this.pausedAt = 0;
    this.sendPhase();
  }

  /**
   * The lobby countdown: runs while everybody here has a fighter and said ready (and some mode can start with
   * them). Anyone joining, changing fighter or taking back the ready stops it; at zero the round starts.
   */
  private tickCountdown(): void {
    const here = this.present();
    const allReady =
      here.length > 0 &&
      here.every((member) => member.character !== undefined && member.ready) &&
      this.availableModes().length > 0;
    if (!allReady) {
      if (this.phaseEndsAt > 0) this.enter('attract', null);
      return;
    }
    if (this.phaseEndsAt === 0) this.enter('attract', this.data.event.timings.lobbyCountdownMs);
    else if (this.now >= this.phaseEndsAt) this.startVote();
  }

  /** Enabled modes this server implements and that can start with the people here right now. */
  private availableModes(): ModeId[] {
    const count = this.contenders().length;
    return this.data.event.enabledModes.filter(
      (id) =>
        IMPLEMENTED_MODES.includes(id) &&
        count >= this.data.modes[id].minPlayers &&
        (id !== 'production_bug' || this.bugCandidate() !== undefined),
    );
  }

  /** The champion, if they are here and ready to be the Bug. */
  private bugCandidate(): Member | undefined {
    const member = this.champion ? this.members.get(this.champion.memberId) : undefined;
    return member && this.contenders().includes(member) ? member : undefined;
  }

  /** Who plays if the operator starts now: here, with a fighter, and ready. Longest wait first. */
  private contenders(): Member[] {
    return this.present()
      .filter((member) => member.character !== undefined && member.ready)
      .sort((a, b) => (a.queuedSince || Infinity) - (b.queuedSince || Infinity) || a.order - b.order);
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
      this.beginRound(this.contenders());
      return;
    }
    this.mode = undefined;
    this.enter('vote', this.data.event.timings.voteMs);
    for (const member of this.present()) {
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
    this.beginRound(this.contenders());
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

  /**
   * Start a round of `this.mode` with the first of `line` that fit. The Bug must be in its own round.
   * Everyone already has a fighter (chosen in the lobby), so the fight starts right away.
   */
  private beginRound(line: Member[]): void {
    let mode = this.modeConfig();
    if (mode?.id === 'production_bug' && !line.some((member) => member.id === this.champion?.memberId)) {
      // The Bug walked away: play a plain free for all instead, if that is allowed.
      this.mode = this.data.event.enabledModes.includes('deathmatch') ? 'deathmatch' : undefined;
      mode = this.modeConfig();
    }
    const bugId = mode?.id === 'production_bug' ? this.champion?.memberId : undefined;
    const players = [...line]
      .sort((a, b) => Number(b.id === bugId) - Number(a.id === bugId))
      .slice(0, this.capacity());
    if (!mode || players.length < mode.minPlayers) {
      this.reset(); // people walked away in the meantime
      return;
    }
    for (const member of this.members.values()) {
      member.playing = false;
      member.offer = undefined;
      member.again = false;
      member.lastMe = '';
    }
    // Somebody watching may hold the same fighter as a late joiner of the last round: the players keep theirs.
    this.dropDuplicates(players);
    for (const member of players) {
      member.playing = true;
      member.queuedSince = 0;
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
    this.worldLag = 0;
    for (const member of players) this.addFighter(member);
    this.rules.start?.(this.world);
    this.roundStartedAt = this.now;
    this.enter('playing', isEndless(mode) ? null : this.data.event.roundSeconds * 1000);
    for (const member of this.present()) if (!member.playing) this.sendQueue(member);
    this.sendLobby();
  }

  /** One fighter each: `keep` hold on to theirs, then first come first; the others choose again. */
  private dropDuplicates(keep: Member[]): void {
    const taken = new Set<CharacterId>();
    const order = [...keep, ...[...this.members.values()].sort((a, b) => a.order - b.order)];
    for (const member of new Set(order)) {
      if (!member.character) continue;
      if (taken.has(member.character)) {
        member.character = undefined;
        member.ready = false;
      } else taken.add(member.character);
    }
  }

  /** Give free places to the people in the queue, longest wait first. */
  private admitWaiting(): void {
    const waiting = this.present()
      .filter((member) => !member.playing)
      .sort((a, b) => (a.queuedSince || Infinity) - (b.queuedSince || Infinity) || a.order - b.order);
    for (const member of waiting) this.admit(member);
  }

  /**
   * Let a member into the running round if the mode allows late joins and there is room: with the fighter
   * they chose in the lobby if nobody plays it, otherwise they pick from what is left. Outside a round this
   * does nothing (the lobby is where people get in); with no room they are told their place in the queue.
   */
  private admit(member: Member): void {
    const mode = this.modeConfig();
    if (!mode || this.phase !== 'playing') return;
    if (this.playgroundOn) {
      this.playgroundAdmit(member); // no limits and no queue in the playground
      this.sendLobby();
      return;
    }
    if (!mode.lateJoin || this.players().length >= this.capacity() || this.freeCharacters().length === 0) {
      this.sendQueue(member);
      return;
    }
    const own = member.character !== undefined && this.freeCharacters().includes(member.character);
    member.playing = true;
    member.queuedSince = 0;
    if (own) {
      this.addFighter(member);
      this.sendLobby();
      return;
    }
    member.character = undefined;
    this.offerTo(member);
  }

  private freeCharacters(): CharacterId[] {
    const taken = new Set(this.players().map((member) => member.character));
    return this.data.event.enabledCharacters.filter((id) => !taken.has(id));
  }

  private offerTo(member: Member): void {
    member.offer = shuffle(this.freeCharacters(), this.rng).slice(0, OFFER_SIZE);
    member.offerEndsAt = this.now + this.data.event.timings.pickMs;
    this.out.toPhone(member.id, 'offer', { characters: member.offer });
  }

  private onPick(member: Member, id: CharacterId): void {
    if (this.phase === 'attract') {
      this.onLobbyPick(member, id);
      return;
    }
    if (!member.playing || member.character || !member.offer?.includes(id)) return;
    if (!this.freeCharacters().includes(id)) {
      this.offerTo(member); // someone was faster: offer again from what is left
      return;
    }
    this.assign(member, id);
  }

  /** In the lobby anyone may take (or swap to) any enabled fighter nobody else holds. Changing un-readies. */
  private onLobbyPick(member: Member, id: CharacterId): void {
    const held = [...this.members.values()].some((other) => other !== member && other.character === id);
    if (!this.data.event.enabledCharacters.includes(id) || held) {
      this.sendSeat(member); // someone was faster: show what is free now
      return;
    }
    if (member.character !== id) member.ready = false;
    member.character = id;
    this.sendLobby();
  }

  private onReady(member: Member, ready: boolean): void {
    if (this.phase !== 'attract' || !member.character || member.ready === ready) return;
    member.ready = ready;
    this.sendLobby();
  }

  /** Results screen: a rematch needs every player (see `tick`). */
  private onPlayAgain(member: Member): void {
    if (this.phase !== 'results' || !member.playing || member.again) return;
    member.again = true;
    this.sendLobby();
  }

  /** Results screen: one player is enough to take everybody back to the lobby (to swap people in). */
  private onToLobby(member: Member): void {
    if (this.phase === 'results' && member.playing) this.reset();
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

    if (this.playgroundOn) this.keepDummies(world);
    let steps = 0;
    while (this.now - this.simTime >= TICK_MS && steps < MAX_CATCH_UP_STEPS) {
      this.rules?.step?.(world);
      world.step(TICK_MS);
      this.simTime += TICK_MS;
      steps += 1;
    }
    if (this.now - this.simTime >= TICK_MS) this.simTime = this.now; // too far behind: drop the gap
    world.now = this.simTime - this.worldLag;

    if (steps > 0) {
      // No time limit: the clock counts up instead.
      const clock = this.phaseEndsAt > 0 ? this.phaseEndsAt - this.now : this.now - this.roundStartedAt;
      // `t` is the server clock (the screen syncs to it); the world's own clock lags by the time spent paused.
      this.out.toScreens('snapshot', { ...world.snapshot(clock), t: this.simTime });
      this.meTurn = !this.meTurn;
      if (this.meTurn) this.sendMe(); // every other tick = at most 10/s
    }
    const timeUp = this.phaseEndsAt > 0 && this.now >= this.phaseEndsAt;
    if (this.playgroundOn) return; // the playground never ends on its own
    if (timeUp || world.players().length === 0 || this.rules?.finished?.(world)) this.endRound();
  }

  private sendMe(): void {
    if (!this.world) return;
    for (const fighter of this.world.fighters.values()) {
      const member = this.members.get(fighter.id);
      if (!member?.connected) continue;
      const me = this.world.me(fighter);
      // World time -> server time, which is what the phone compares against.
      if (me.blindedUntil !== undefined) me.blindedUntil += this.worldLag;
      if (me.boostUntil !== undefined) me.boostUntil += this.worldLag;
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

  /** Last `roundEnd` sent to each player, for a phone that reconnects on the results screen. */
  private readonly lastRoundEnd = new Map<string, ServerToPhone['roundEnd']>();

  private resendRoundEnd(member: Member): void {
    const payload = this.lastRoundEnd.get(member.id);
    if (payload) this.out.toPhone(member.id, 'roundEnd', payload);
  }

  private endRound(): void {
    const world = this.world;
    const result = world && this.rules ? this.rules.result(world) : { ranking: [] as RankingEntry[] };
    const { ranking } = result;
    this.lastRoundEnd.clear();
    this.crown(result.winnerId, result.bugWon);
    this.out.toScreens('roundEnd', { ranking, ...(result.teams ? { teams: result.teams } : {}) });
    ranking.forEach((entry, index) => {
      const fighter = world?.fighter(entry.id);
      const payload = { rank: index + 1, kos: entry.kos, bestScore: fighter?.bestScore ?? 0, tip: this.tipFor(entry.character) };
      this.lastRoundEnd.set(entry.id, payload);
      this.out.toPhone(entry.id, 'roundEnd', payload);
    });
    for (const member of this.members.values()) member.again = false;
    this.enter('results', null); // waits for the players: play again, or back to the lobby
    this.sendLobby();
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

  /** Back to the lobby: no round, nobody is ready. Members and their fighters stay. */
  private reset(): void {
    this.playgroundOn = false;
    this.world = null;
    this.rules = null;
    this.mode = undefined;
    this.dropDuplicates(this.players());
    for (const member of this.members.values()) {
      member.playing = false;
      member.offer = undefined;
      member.ready = false;
      member.again = false;
      member.lastMe = '';
    }
    this.enter('attract', null); // no countdown until everybody says ready again
    this.sendLobby();
  }

  // --- playground (dev) -----------------------------------------------------

  /** The member behind a phone's token (the playground's HTTP API knows phones only by token). */
  memberByToken(token: string): Member | undefined {
    return this.byToken.get(token);
  }

  playgroundState(member?: Member): PlaygroundState {
    const fighter = member ? this.world?.fighter(member.id) : undefined;
    return {
      active: this.playgroundOn,
      mode: this.playgroundOn ? this.mode : undefined,
      modes: this.data.event.enabledModes.filter((id) => IMPLEMENTED_MODES.includes(id)),
      characters: this.data.event.enabledCharacters,
      character: member?.character,
      boost: fighter !== undefined && this.world !== null && this.world.now < fighter.boostUntil,
      bugs: this.playgroundOn ? this.playgroundBugs().length : 0,
      taken: this.playgroundOn ? this.playgroundTaken(member) : [],
    };
  }

  /**
   * A tester's phone asked for something in the playground: a round for trying out fighters. It has no timer,
   * no player limits, the same fighter may be played twice, and it only ends with `exit` (or the operator's
   * "to lobby"). Any action but `exit` opens it, from any phase, with everybody who is connected.
   * False = the action does not apply (unknown fighter or mode, nothing to act on).
   */
  playground(memberId: string, action: PlaygroundAction, now: number): boolean {
    const member = this.members.get(memberId);
    if (!member) return false;
    this.now = now;
    const { enabledCharacters, enabledModes } = this.data.event;
    if (action.action === 'exit') {
      if (this.playgroundOn) this.reset();
      return true;
    }
    if (action.action === 'character' && !enabledCharacters.includes(action.id)) return false;
    if (action.action === 'mode' && !(enabledModes.includes(action.mode) && IMPLEMENTED_MODES.includes(action.mode))) return false;
    if (action.action === 'character') {
      // One of each: a fighter somebody else plays in the sandbox is not free.
      if (this.playgroundOn && this.playgroundTaken(member).includes(action.id)) return false;
      member.character = action.id; // before the round opens: they enter as this one
    }

    const opened = !this.playgroundOn;
    if (opened) this.openPlayground(action.action === 'mode' ? action.mode : PLAYGROUND_DEFAULT_MODE, member);
    const world = this.world;
    if (!world) return false;
    const fighter = world.fighter(member.id);

    switch (action.action) {
      case 'enter':
        break;
      case 'character': {
        if (opened || fighter?.character.id === action.id) break;
        // Same place, same boost: only the fighter changes.
        world.removeFighter(member.id);
        this.addFighter(member);
        const next = world.fighter(member.id);
        if (fighter?.alive && next) {
          next.x = fighter.x;
          next.z = fighter.z;
          next.rot = fighter.rot;
        }
        if (fighter && next) next.boostUntil = fighter.boostUntil;
        this.sendLobby();
        break;
      }
      case 'mode':
        if (!opened && this.mode !== action.mode) this.openPlayground(action.mode, member);
        break;
      case 'bugs': {
        const mode = this.modeConfig();
        if (!mode) return false;
        world.hasNpcs = true; // snapshots carry `enemies` from now on, in any mode
        const room = PLAYGROUND_MAX_BUGS - this.playgroundBugs().length;
        for (let i = 0; i < Math.min(action.count, room); i += 1) {
          world.addFighter(playgroundBug(this.data, mode.id, `pbug${this.nextPlaygroundBug++}`));
        }
        break;
      }
      case 'clearBugs':
        for (const bug of this.playgroundBugs()) world.removeFighter(bug.id);
        break;
      case 'heal':
        if (!fighter) return false;
        if (fighter.alive) fighter.hp = fighter.maxHp;
        else fighter.respawnAt = world.now; // back on the field on the next tick
        break;
      case 'boost':
        if (!fighter) return false;
        fighter.boostUntil = world.now < fighter.boostUntil ? 0 : world.now + PLAYGROUND_BOOST_MS;
        break;
    }
    member.lastMe = '';
    return true;
  }

  /** (Re)start the playground round in `modeId`. `by` asked for it: in Production Bug they are the Bug. */
  private openPlayground(modeId: ModeId, by: Member): void {
    this.mode = modeId;
    this.playgroundOn = true;
    for (const member of this.members.values()) {
      member.playing = false;
      member.ready = false;
      member.again = false;
      member.offer = undefined;
      member.vote = undefined;
      member.lastMe = '';
    }
    this.rules = createMode({ data: this.data, mode: this.data.modes[modeId], rng: this.rng, championId: by.id });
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
    this.worldLag = 0;
    // Whoever asked goes first: they keep the fighter they asked for, the others get what is free.
    for (const member of new Set([by, ...this.present()])) this.playgroundAdmit(member);
    this.world.hasNpcs = true; // the dummies travel in the snapshots' `enemies`, in any mode
    this.dummyBackAt = [];
    this.keepDummies(this.world);
    this.rules.start?.(this.world);
    this.roundStartedAt = this.now;
    this.enter('playing', null);
    this.sendLobby();
  }

  /** Fighters the other people in the sandbox play. */
  private playgroundTaken(member?: Member): CharacterId[] {
    return this.players()
      .filter((other) => other !== member && other.character)
      .map((other) => other.character as CharacterId);
  }

  /** The bugs let in by hand or by the mode, without the practice dummies. */
  private playgroundBugs(): Fighter[] {
    return (this.world?.npcs() ?? []).filter((npc) => !isPlaygroundDummy(npc.id));
  }

  /** Every dummy spot has its dummy; a knocked-out one is back after `PLAYGROUND_DUMMY_BACK_MS`. */
  private keepDummies(world: World): void {
    const mode = this.mode;
    if (!mode) return;
    PLAYGROUND_DUMMY_SPOTS.forEach((spot, index) => {
      const dummy = playgroundDummy(this.data, mode, index);
      if (world.fighter(dummy.id)) {
        this.dummyBackAt[index] = world.now + PLAYGROUND_DUMMY_BACK_MS;
        return;
      }
      if (world.now < (this.dummyBackAt[index] ?? 0)) return;
      const placed = world.addFighter(dummy);
      placed.x = spot.x;
      placed.z = spot.z;
      placed.rot = Math.PI / 2; // facing the viewer
    });
  }

  /**
   * Into the playground with the fighter they have, if nobody else there plays it; otherwise with the first
   * free one. Never two of the same fighter: with every fighter taken the member waits in the queue.
   */
  private playgroundAdmit(member: Member): void {
    if (this.world?.fighter(member.id)) return;
    const taken = this.playgroundTaken(member);
    if (!member.character || taken.includes(member.character)) {
      member.character = this.data.event.enabledCharacters.find((id) => !taken.includes(id));
    }
    if (!member.character) {
      member.playing = false;
      this.sendQueue(member);
      return;
    }
    member.playing = true;
    member.queuedSince = 0;
    member.offer = undefined;
    if (!this.world?.fighter(member.id)) this.addFighter(member);
  }

  // --- messages -------------------------------------------------------------

  private lobby(): ServerToScreen['lobby'] {
    const players = [...this.members.values()]
      .sort((a, b) => a.order - b.order)
      .map(
        ({ id, name, color, character, ready, playing, again }): LobbyPlayer => ({
          id,
          name,
          color,
          ...(character ? { character } : {}),
          ...(ready ? { ready: true as const } : {}),
          ...(playing ? { playing: true as const } : {}),
          ...(again ? { again: true as const } : {}),
        }),
      );
    return { players, ...(this.phase === 'vote' ? { votes: this.voteCounts() } : {}) };
  }

  /** Who is here changed (people, fighters, ready, rematch): the screen and every phone hear about it. */
  private sendLobby(): void {
    this.out.toScreens('lobby', this.lobby());
    for (const member of this.present()) this.sendSeat(member);
  }

  /** A member's own place: their fighter and the ones others hold; on the results screen the rematch count. */
  private sendSeat(member: Member): void {
    const taken = [...this.members.values()]
      .filter((other) => other !== member && other.character)
      .map((other) => other.character as CharacterId);
    this.out.toPhone(member.id, 'lobbyState', {
      ...(member.character ? { character: member.character } : {}),
      ready: member.ready,
      taken,
    });
    if (this.phase !== 'results' || !member.playing) return;
    const players = this.players().filter((other) => other.connected);
    this.out.toPhone(member.id, 'rematch', {
      again: member.again,
      count: players.filter((other) => other.again).length,
      of: players.length,
    });
  }

  /** Tell a member they are waiting: their place in the line. Nobody knows when the next round starts. */
  private sendQueue(member: Member): void {
    if (member.queuedSince === 0) member.queuedSince = this.now;
    const waiting = this.present()
      .filter((other) => !other.playing && other.queuedSince > 0)
      .sort((a, b) => a.queuedSince - b.queuedSince || a.order - b.order);
    this.out.toPhone(member.id, 'queue', { position: waiting.indexOf(member) + 1, startsAt: 0 });
  }

  /** Positions and the countdown changed for everyone in the line. */
  private refreshQueue(): void {
    for (const member of this.present()) if (!member.playing && member.queuedSince > 0) this.sendQueue(member);
  }
}
