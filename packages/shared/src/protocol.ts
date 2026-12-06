/**
 * Network contract. Mirrors docs/PROTOCOL.md, which is the source of truth.
 * Do not change message shapes here without the lead's approval.
 */

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

export const ROLES = ['phone', 'screen', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Endpoint: `ws://<host>:<port>/ws?role=phone|screen|admin` */
export const WS_PATH = '/ws';

export const PING = 'ping';
export const PONG = 'pong';

/** The server sends `ping` this often; the client answers `pong`. */
export const HEARTBEAT_INTERVAL_MS = 5000;
/** A peer that stays silent this long is dropped. */
export const HEARTBEAT_TIMEOUT_MS = 15000;
/** Client reconnect delays: 1 s, 2 s, 4 s, then 5 s forever. */
export const RECONNECT_BACKOFF_MS: readonly number[] = [1000, 2000, 4000, 5000];
/** A dropped player stays in the game as "disconnected" this long before being removed. */
export const DISCONNECT_GRACE_MS = 30000;
/** The server simulates and sends `snapshot` at this rate. Phones send `input` / `aim` at most this often. */
export const TICK_RATE_HZ = 20;
/** `me` is sent on change, at most this often. */
export const ME_MAX_RATE_HZ = 10;

/** Wire format, both directions: `{ "t": "<event>", "d": { ...payload } }`. */
export interface Envelope {
  t: string;
  d?: unknown;
}

export function encode(t: string, d?: unknown): string {
  return JSON.stringify(d === undefined ? { t } : { t, d });
}

/** Returns null for anything that is not a valid envelope. Never throws. */
export function decode(raw: string): Envelope | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { t, d } = parsed as { t?: unknown; d?: unknown };
  if (typeof t !== 'string' || t.length === 0) return null;
  return { t, d };
}

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

/** Short id, e.g. "p7". */
export type PlayerId = string;

export const CHARACTER_IDS = ['kodee', 'ferris', 'leo', 'storm', 'grip', 'idea', 'air'] as const;
export type CharacterId = (typeof CHARACTER_IDS)[number];

export const MODE_IDS = ['deathmatch', 'bug_swarm'] as const;
export type ModeId = (typeof MODE_IDS)[number];

export const SHAPE_IDS = [
  'lambda',
  'safe_call',
  'amp',
  'try',
  'shr',
  'ushr',
  'braces',
  'dollar',
  'sigma',
  'empty_set',
  'bang',
  'check',
  'whirl',
  'loop',
] as const;
export type ShapeId = (typeof SHAPE_IDS)[number];

export const ATTACK_KINDS = ['stack', 'burst'] as const;
export type AttackKind = (typeof ATTACK_KINDS)[number];

export const PHASES = ['attract', 'vote', 'pick', 'playing', 'results', 'tip'] as const;
export type Phase = (typeof PHASES)[number];

/** Pickup ids, GAME_DESIGN §7. */
export const PICKUP_IDS = ['refactor', 'code_completion', 'multi_cursor', 'ctrl_z', 'debugger'] as const;
export type PickupId = (typeof PICKUP_IDS)[number];

/** Stackable items that bugs drop (Bug Swarm), `data/items.json`. */
export const ITEM_IDS = [
  'knife',
  'shield',
  'apple',
  'clover',
  'tent',
  'vampire_fangs',
  'baseball_bat',
  'winged_boots',
  'boxing_gloves',
  'rocket',
  'cardboard_box',
] as const;
export type ItemId = (typeof ITEM_IDS)[number];

/** What lies (or flies) on the ground in Bug Swarm: an item on its way to its owner, or a healing orb. */
export const HEAL_ORB = 'heal_orb';
export type DropType = ItemId | typeof HEAL_ORB;

/** Things a fighter places on the ground: Linter's wall. */
export const TRAP_TYPES = ['wall'] as const;
export type TrapType = (typeof TRAP_TYPES)[number];

export const PLAYER_STATES = ['alive', 'dead', 'shielded'] as const;
export type PlayerState = (typeof PLAYER_STATES)[number];

/**
 * The bugs of Bug Swarm: a `tick` walks up and bites, a `mosquito` flies, keeps its distance and spits, a `titan`
 * walks up and charges.
 */
export const ENEMY_KINDS = ['tick', 'mosquito', 'titan'] as const;
export type EnemyKind = (typeof ENEMY_KINDS)[number];

/**
 * What a bug is doing besides moving, so the screen can animate it: `windup` = it is about to charge (titan) or
 * spit (mosquito), `charge` = a titan's dash, `attack` = it has just bitten or spat.
 */
export const ENEMY_ACTS = ['windup', 'charge', 'attack'] as const;
export type EnemyAct = (typeof ENEMY_ACTS)[number];

/**
 * `chain` = one arc of Storm's lightning: it starts at `playerId` (the fighter or bug it jumps from) and lands
 * at `x`/`z`.
 */
export const FX_TYPES = ['hit', 'ko', 'perfect', 'fizzle', 'pickup', 'reflect', 'heal', 'stun', 'chain'] as const;
export type FxType = (typeof FX_TYPES)[number];

export const GLYPH_MAX_STROKES = 3;
/** Strokes are resampled to about this many points before they are sent. */
export const GLYPH_POINTS_PER_STROKE = 32;

/**
 * Strokes normalized to 0..1 inside the drawing's own bounding box, ~32 points per stroke,
 * each coordinate quantized to 0..255. Max 3 strokes.
 * Each stroke = [x0, y0, x1, y1, ...] (uint8 values).
 */
export interface Glyph {
  strokes: number[][];
}

export interface LoadedAttack {
  shape: ShapeId;
  kind: AttackKind;
  glyphId: string;
  /** STACK: xN, BURST: shots left. */
  charges: number;
  maxCharges: number;
}

export interface PhasePayload {
  phase: Phase;
  /** Server ms. 0 = no time limit (a `playing` round of an endless mode such as Bug Swarm). */
  endsAt: number;
  mode?: ModeId;
  /** Present only while the operator has paused the round from the big screen. */
  paused?: true;
}

// ---------------------------------------------------------------------------
// Phone -> server
// ---------------------------------------------------------------------------

export interface PhoneToServer {
  /** `token` from localStorage resumes the same player. */
  join: { name: string; token?: string };
  /**
   * In the lobby (`attract`): take, or change to, any enabled character nobody else holds (see `lobbyState`).
   * As a late joiner in a running round: must be one of the offered characters.
   */
  pickCharacter: { id: CharacterId };
  /** Lobby: "I am ready" / "not yet". Needs a character. The operator's `start` plays with the ready ones. */
  ready: { ready: boolean };
  /** Results: this player wants a rematch. It starts when every player still connected asked for it. */
  playAgain: Record<never, never>;
  /** Results: back to the lobby for everybody. One player is enough. */
  toLobby: Record<never, never>;
  vote: { mode: ModeId };
  /** Joystick -1..1, x = screen right (+x), y = screen DOWN (+z). Sent <= 20/s, fire-and-forget (latest wins). */
  input: { x: number; y: number };
  /** The server re-scores; the server score is authoritative. */
  draw: { glyph: Glyph; localScore: number };
  /** Finger went down on FIRE. The server does not fire yet (it waits for `aim`, `fireUp` or `holdMs`). */
  fireDown: Record<never, never>;
  /** Only while dragging past the dead zone. Radians, atan2(z, x): 0 = right, PI/2 = down the screen. <= 20/s. */
  aim: { angle: number };
  /** `angle` present = aimed release. Absent = tap or hold release: auto-aim. */
  fireUp: { angle?: number };
  /** Queue / practice mode, answered with `practiceResult`. */
  practiceDraw: { glyph: Glyph };
}

// ---------------------------------------------------------------------------
// Server -> phone
// ---------------------------------------------------------------------------

export interface MePayload {
  hp: number;
  maxHp: number;
  character: CharacterId;
  targetShape: ShapeId;
  loaded: LoadedAttack[];
  /** Server ms. FIRE is greyed out until then. */
  blindedUntil?: number;
  /** Server ms. The target shape is the boost shape until then. */
  boostUntil?: number;
  /** Items held, in the order they were first picked up. Absent while the player has none. */
  items?: { id: ItemId; count: number }[];
}

export interface ServerToPhone {
  welcome: { id: PlayerId; token: string; color: string; serverTime: number };
  phase: PhasePayload;
  /** 1-3 characters, for a late joiner of a running round. */
  offer: { characters: CharacterId[] };
  /** The member's place: their character, whether they said ready, and the characters other people hold. Sent on change. */
  lobbyState: { character?: CharacterId; ready: boolean; taken: CharacterId[] };
  /** Results, to each player: did they ask for a rematch, and how many of the players have. */
  rematch: { again: boolean; count: number; of: number };
  voteStart: { modes: ModeId[]; endsAt: number };
  /** `startsAt` 0 = unknown: the round being played has no time limit. */
  queue: { position: number; startsAt: number };
  /** Sent on change, <= 10/s. */
  me: MePayload;
  drawResult: { shape: ShapeId; score: number; fizzle: boolean };
  practiceResult: { shape: ShapeId; score: number };
  roundEnd: { rank: number; kos: number; bestScore: number; tip: string };
}

// ---------------------------------------------------------------------------
// Server -> screen
// ---------------------------------------------------------------------------

export interface LobbyPlayer {
  id: PlayerId;
  name: string;
  color: string;
  character?: CharacterId;
  /** Said ready in the lobby. */
  ready?: true;
  /** In the round being played, or just played (results). */
  playing?: true;
  /** Asked for a rematch on the results screen. */
  again?: true;
}

export interface SnapshotPlayer {
  id: PlayerId;
  x: number;
  z: number;
  rot: number;
  hp: number;
  maxHp: number;
  character: CharacterId;
  color: string;
  state: PlayerState;
  /** Radians, present only while that player is dragging to aim. */
  aim?: number;
  /** The FIFO queue, next shot first. `shape` tells the screen which attack fires next (for the aim indicator). */
  loaded: { glyphId: string; shape: ShapeId; charges: number }[];
  /** Team modes only: 0 or 1. Absent = free for all. */
  team?: number;
  /** Size multiplier, present only when it is not 1 (no current mode resizes a player). */
  scale?: number;
}

/**
 * A flying shot, or a lingering attack area that the screen draws from the attack's `geometry`:
 * - `beam` (Idea's laser): `x`/`z` = where the beam ends (its range, or the first obstacle), `rot` = its direction.
 *   It starts at the owner, so it follows them while it lasts.
 * - `spin` (Air's tornado) and `cone` (Linter's slam): `x`/`z` = the owner's centre, `rot` = the aim direction.
 */
export interface SnapshotProjectile {
  id: string;
  glyphId: string;
  shape: ShapeId;
  x: number;
  z: number;
  rot: number;
  ownerId: PlayerId;
  /**
   * Present only for a shot that is not a drawing: the `rocket` item, or a mosquito's `spit` (`ownerId` is then
   * that bug's id). `glyphId` is then empty.
   */
  kind?: 'rocket' | 'spit';
}

/** Bug Swarm: an item flying to `ownerId` (only they can take it), or a healing orb anyone can take. */
export interface SnapshotDrop {
  id: string;
  type: DropType;
  x: number;
  z: number;
  ownerId?: PlayerId;
}

export interface SnapshotPickup {
  id: string;
  type: PickupId;
  x: number;
  z: number;
}

/** A server-driven enemy (Bug Swarm). Not a player: no name, no loaded attacks. */
export interface SnapshotEnemy {
  id: string;
  x: number;
  z: number;
  rot: number;
  hp: number;
  maxHp: number;
  /** Which bug it is. Absent = a plain one (a practice dummy). */
  kind?: EnemyKind;
  /** Present only while the bug is doing it. */
  act?: EnemyAct;
}

export interface SnapshotTrap {
  id: string;
  type: TrapType;
  x: number;
  z: number;
  ownerId: PlayerId;
}

/** Arena plane x/z in metres, origin at the centre. Sent 20/s. */
export interface Snapshot {
  /** Server ms. */
  t: number;
  /** Ms left in the round. In a round without a time limit (`phase.endsAt` 0): ms played so far. */
  timeLeft: number;
  players: SnapshotPlayer[];
  projectiles: SnapshotProjectile[];
  pickups: SnapshotPickup[];
  traps: SnapshotTrap[];
  /** Bug Swarm only; absent in the other modes. */
  enemies?: SnapshotEnemy[];
  /** Bug Swarm only; absent in the other modes. */
  drops?: SnapshotDrop[];
}

export interface FxPayload {
  type: FxType;
  x: number;
  z: number;
  playerId?: PlayerId;
  value?: number;
  text?: string;
}

export interface RankingEntry {
  id: PlayerId;
  name: string;
  character: CharacterId;
  kos: number;
  score: number;
  /** Team modes only. */
  team?: number;
}

/** One row per team, the winner first. Team modes only. */
export interface TeamResult {
  team: number;
  kos: number;
  score: number;
}

export interface ServerToScreen {
  config: { eventName: string; joinUrl: string; arena: string };
  phase: PhasePayload;
  lobby: { players: LobbyPlayer[]; votes?: Record<ModeId, number> };
  /** Sent once per drawing. Snapshots only reference its `id`. */
  glyph: { id: string; playerId: PlayerId; glyph: Glyph; shape: ShapeId; color: string };
  snapshot: Snapshot;
  fx: FxPayload;
  roundEnd: { ranking: RankingEntry[]; teams?: TeamResult[] };
}

/** The operator's keys on the big screen. The admin page sends nothing over WebSocket: it uses HTTP. */
export interface ScreenToServer {
  /** Start the next round from the lobby (`attract`): the vote, or the pick when there is one mode. */
  start: Record<never, never>;
  /** Pause / resume the running round. Ignored outside `playing`. */
  pause: { paused: boolean };
  /** Send everybody back to the lobby, from any phase (ends a running round). */
  toLobby: Record<never, never>;
}
export type AdminToServer = Record<never, never>;
export type ServerToAdmin = Record<never, never>;

// ---------------------------------------------------------------------------
// Event names: one place, so no app spells an event by hand.
// `apps/screen/protocol.gd` mirrors this list.
// ---------------------------------------------------------------------------

export type EventName = typeof PING | typeof PONG | keyof PhoneToServer | keyof ServerToPhone | keyof ServerToScreen | keyof ScreenToServer;

/** `Ev.join === 'join'`. The type forces this list to cover every event in the maps above. */
export const Ev: { readonly [K in EventName]: K } = {
  ping: 'ping',
  pong: 'pong',
  // phone -> server
  join: 'join',
  pickCharacter: 'pickCharacter',
  ready: 'ready',
  playAgain: 'playAgain',
  toLobby: 'toLobby',
  vote: 'vote',
  input: 'input',
  draw: 'draw',
  fireDown: 'fireDown',
  aim: 'aim',
  fireUp: 'fireUp',
  practiceDraw: 'practiceDraw',
  // server -> phone
  welcome: 'welcome',
  phase: 'phase',
  offer: 'offer',
  lobbyState: 'lobbyState',
  rematch: 'rematch',
  voteStart: 'voteStart',
  queue: 'queue',
  me: 'me',
  drawResult: 'drawResult',
  practiceResult: 'practiceResult',
  roundEnd: 'roundEnd',
  // server -> screen
  config: 'config',
  lobby: 'lobby',
  glyph: 'glyph',
  snapshot: 'snapshot',
  fx: 'fx',
  // screen -> server
  start: 'start',
  pause: 'pause',
};

// ---------------------------------------------------------------------------
// Admin (HTTP, PIN in the `x-admin-pin` header)
// ---------------------------------------------------------------------------

export const ADMIN_PIN_HEADER = 'x-admin-pin';

export const AdminRoutes = {
  /** GET -> AdminStats */
  stats: '/api/admin/stats',
  /** GET -> EventConfig, PUT EventConfig */
  config: '/api/admin/config',
  /** POST AdminResetRequest */
  reset: '/api/admin/reset',
  /** GET -> text/csv */
  exportCsv: '/api/admin/export.csv',
} as const;

/** One row of `AdminStats.top`. */
export interface LeaderboardEntry {
  name: string;
  bestScore: number;
  kos: number;
  wins: number;
}

export interface AdminStats {
  playersToday: number;
  rounds: number;
  /** 0-100. */
  avgAccuracy: number;
  top: LeaderboardEntry[];
}

export interface AdminResetRequest {
  /** false = end the round, true = also wipe the leaderboard. */
  hard: boolean;
}
