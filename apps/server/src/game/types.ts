import type { Attack, AttackKind, ChannelGeometry, Character, DropType, EnemyKind, FxPayload, ItemId, ProjectileGeometry, ShapeId, TrapType } from '@sb/shared';
import { ENEMY_KINDS } from '@sb/shared';
import type { ItemStats } from './items';

export interface Shot {
  /** The drawing this shot flies as. */
  glyphId: string;
  /** Damage per hit, already scaled by the drawing's accuracy. */
  dmg: number;
}

/** One slot of the loaded-attack FIFO queue. */
export interface LoadedEntry {
  shape: ShapeId;
  kind: AttackKind;
  maxCharges: number;
  /** Remaining charges (STACK) or shots in the clip (BURST), next one first. */
  shots: Shot[];
}

export interface FireState {
  /** Finger is on FIRE. */
  down: boolean;
  downAt: number;
  /** Dragging past the dead zone: `aim` messages are arriving. */
  aiming: boolean;
  aimAngle: number;
  aimAt: number;
  /** A hold already auto-fired, so releasing must not fire again. */
  holdUsed: boolean;
  /** Aiming timed out: this press can no longer turn into a hold. */
  noHold: boolean;
  /** This press is holding a laser or tornado (see World.autoFire): releasing fires nothing more. */
  channeled: boolean;
}

export interface Poison {
  dps: number;
  until: number;
  nextAt: number;
  sourceId: string;
}

export interface Fighter {
  id: string;
  name: string;
  color: string;
  character: Character;
  x: number;
  z: number;
  /** Facing, radians: 0 = +x, PI/2 = +z. */
  rot: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnAt: number;
  /** Spawn shield: no damage until then. */
  shieldUntil: number;
  /** Latest joystick value, -1..1 (x = screen right = +x, y = screen down = +z). */
  moveX: number;
  moveZ: number;
  loaded: LoadedEntry[];
  /** The target shape is the boost shape until then (Refactor pickup, T7). */
  boostUntil: number;
  slowUntil: number;
  slowPct: number;
  stunUntil: number;
  rootUntil: number;
  blindedUntil: number;
  /** Kodee's `?.` shield: the next hit is absorbed until then. */
  guardUntil: number;
  /** Rusty's `?`: the next projectile that hits is sent back until then. */
  reflectUntil: number;
  poisons: Poison[];
  fire: FireState;
  nextShotAt: number;
  /**
   * A shot the player asked for while the attack was still cooling down. It fires as soon as it can, so quick
   * taps are not swallowed. `angle` null = auto-aim. Dropped after `until` (`event.fire.bufferMs`).
   */
  queuedShot: { angle: number | null; until: number } | null;
  /** An aimed BURST clip that keeps emptying in its locked direction after release. */
  burst: { entry: LoadedEntry; angle: number } | null;
  /** The laser or tornado this fighter has on the field right now (held FIRE steers and chains it). */
  channel: Zone | null;
  kos: number;
  deaths: number;
  dmgDealt: number;
  bestScore: number;
  /** Team modes: fighters on the same team cannot hurt each other. Null = free for all. */
  team: number | null;
  /** Size multiplier for the body (Bug Swarm bugs set it per kind). */
  scale: number;
  /** A server-driven enemy (Bug Swarm): walks at the nearest enemy and bites on contact. Null = a player. */
  npc: Npc | null;
  /** Items held (Bug Swarm drops): id -> copies, in the order they were first picked up. Kept through a KO. */
  items: Map<ItemId, number>;
  /** What the items add up to; recomputed when one is picked up. */
  stats: ItemStats;
  /** Max HP before items (apple). */
  baseMaxHp: number;
  /** Bugs squashed since the last item, and how many it takes for the next one (0 = not rolled yet). */
  bugKills: number;
  killsToItem: number;
  /** Server ms since the joystick has been at rest (tent). */
  stillSince: number;
  nextRegenAt: number;
  nextRocketAt: number;
}

/** Bug Swarm: an item on its way to the player who earned it, or a healing orb anyone can take. */
export interface Drop {
  id: string;
  type: DropType;
  x: number;
  z: number;
  /** Only this player can take it (items). Null = anyone (orbs). */
  ownerId: string | null;
  /** Items: server ms when it starts flying to its owner. */
  magnetAt: number;
  /** Orbs: server ms when it disappears. */
  until: number;
}

/** The bugs of Bug Swarm: a tick walks up and bites, a mosquito flies and spits, a titan walks up and charges. */
export const BUG_KINDS = ENEMY_KINDS;
export type BugKind = EnemyKind;

/** A mosquito's spit (`data/modes.json`, `mosquito*`). */
export interface SpitSpec {
  /** It spits from this far, and comes closer when it is farther away. */
  rangeM: number;
  /** It backs off when the target is nearer than this. */
  keepM: number;
  /** It hangs still this long before the spit leaves: the warning. */
  windupMs: number;
  speedMps: number;
  radiusM: number;
  /** How far the spit flies. */
  reachM: number;
}

/** A titan's charge (`data/modes.json`, `titan*`). */
export interface ChargeSpec {
  /** It stops walking and winds up when the target is this near (between the two bodies). */
  triggerM: number;
  /** It stands still this long before it dashes: the warning. */
  windupMs: number;
  speedMps: number;
  /** A dash is this long, unless something solid stops it first. */
  distanceM: number;
  /** It catches its breath this long after its last dash. */
  restMs: number;
  /** Chance that a second dash follows the first one (after `againWindupMs`). */
  againChance: number;
  againWindupMs: number;
  /** Whoever it runs into is thrown this far aside. */
  knockM: number;
}

/** What a bug is doing right now instead of walking. */
export type NpcAct =
  | { type: 'windup'; until: number; again: boolean }
  | { type: 'charge'; angle: number; leftM: number; hit: Set<string>; again: boolean }
  | { type: 'rest'; until: number }
  /** It has just bitten or spat: nothing but a picture for the screen. */
  | { type: 'attack'; until: number };

export interface NpcSpec {
  /** A bite, a spit or a charge deals this much. */
  contactDmg: number;
  /** Ms between two bites or two spits. */
  hitMs: number;
  /** Which bug it is, and so how it fights. Absent = a plain walker that bites (a practice dummy). */
  kind?: BugKind;
  /** It flies: rock, water and walls do not stop it. */
  flying?: boolean;
  spit?: SpitSpec;
  charge?: ChargeSpec;
}

export interface Npc extends NpcSpec {
  nextHitAt: number;
  act: NpcAct | null;
  /** Where it looks while it does not look the way it moves (a mosquito keeps its eyes on the target). */
  face: number | null;
  /** Which way a mosquito circles its target: 1 or -1. */
  strafe: number;
}

export interface Projectile {
  id: string;
  glyphId: string;
  shape: ShapeId;
  ownerId: string;
  x: number;
  z: number;
  /** Direction of travel, radians. */
  angle: number;
  /** m/s. */
  speed: number;
  radius: number;
  range: number;
  travelled: number;
  dmg: number;
  /** The attack's geometry: the numbers this projectile flies by. */
  geometry: ProjectileGeometry;
  /** Shared by every projectile of one shot (a fan of pellets). */
  volley: Volley;
  hooks: EffectHooks;
  /** Fighters already hit by this pass, so a piercing projectile hits each one once. */
  hit: Set<string>;
  /** Boomerangs (`geometry.returnSpeedMps`): on the way back to the owner. */
  returning: boolean;
  /** `travelled` when it turned for home (boomerang speed curve). */
  turnedAtM: number;
  /** `geometry.lifeMs`: the world time it is gone at, Infinity = no lifetime. */
  until: number;
  /** `geometry.bounces` it still has: jumps from a hit target on to the next one. */
  bouncesLeft: number;
  /** Not a drawing but an item's shot or a mosquito's spit. Its damage is flat: the owner's items do not change it. */
  kind?: 'rocket' | 'spit';
}

/**
 * An attack that stays on the field for a while: Idea's laser (`beam`), Air's tornado (`spin`), or just the
 * short-lived picture of an instant `cone` (Linter's slam). Sent to the screen in `snapshot.projectiles`.
 */
export interface Zone {
  id: string;
  glyphId: string;
  shape: ShapeId;
  ownerId: string;
  /** The laser or tornado this zone deals damage with; null = only a picture (a slash that already hit). */
  geometry: ChannelGeometry | null;
  /** Aim direction, radians. A laser keeps it while its owner moves; a held, dragged FIRE turns it (World.holdChannel). */
  angle: number;
  /** Where the screen draws it: the owner's centre, or for a laser the point where the beam ends. */
  x: number;
  z: number;
  /** Server ms when it disappears. */
  until: number;
  /** Server ms of the next damage tick. */
  nextTickAt: number;
  ticksLeft: number;
  /** Damage per tick, already scaled by accuracy. */
  dmg: number;
  hooks: EffectHooks;
}

export interface Volley {
  /** The direction the shot was aimed in. */
  angle: number;
  /** Targets an effect already handled once for the whole volley. */
  shoved: Set<string>;
}

/** One shot leaving the front of a fighter's queue. */
export interface FireInfo {
  owner: Fighter;
  shape: ShapeId;
  glyphId: string;
  attack: Attack;
  /** Direction, radians. */
  angle: number;
  /** Damage per hit, already scaled by accuracy. */
  dmg: number;
}

/** A straight wall piece: the segment a-b, `halfThickness` to each side. */
export interface WallShape {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfThickness: number;
  /** Unit normal pointing away from whoever raised it (used when something sits exactly on the line). */
  nx: number;
  nz: number;
}

/** Something on the ground: Linter's wall. Shown in `snapshot.traps`. */
export interface Trap {
  id: string;
  type: TrapType;
  ownerId: string;
  x: number;
  z: number;
  /** Server ms when it disappears. */
  until: number;
  /** Solid for fighters and projectiles. */
  wall: WallShape | null;
}

export type NewTrap = Omit<Trap, 'id'>;

/** What an effect may do to the world. The world implements it; effects never touch state directly. */
export interface EffectContext {
  readonly now: number;
  readonly playerRadiusM: number;
  fighter(id: string): Fighter | undefined;
  /** Alive fighters the owner can hit. */
  enemiesOf(ownerId: string): Fighter[];
  /** Shove a fighter. Returns true when a wall or obstacle stopped it short. */
  push(target: Fighter, angle: number, distanceM: number): boolean;
  slow(target: Fighter, pct: number, ms: number): void;
  poison(target: Fighter, dps: number, ms: number, sourceId: string): void;
  stun(target: Fighter, ms: number): void;
  /** Thrown into the air for `ms`: a short stun the screen shows as a hop (`fx: stun`, `value` = ms). */
  knockUp(target: Fighter, ms: number): void;
  /** Move one loaded charge from one fighter's queue to another's. False when there was nothing to take. */
  stealCharge(from: Fighter, to: Fighter): boolean;
  /** Alive teammates of the owner (never the owner; empty in a free for all). */
  alliesOf(ownerId: string): Fighter[];
  /** Nothing solid (rock, a placed wall) between the two points. */
  lineOfSight(ax: number, az: number, bx: number, bz: number): boolean;
  /** Body radius in metres (scaled). */
  radiusOf(fighter: Fighter): number;
  /** Returns the damage actually dealt. */
  damage(target: Fighter, amount: number, sourceId: string): number;
  /** Returns the HP actually restored. Emits `fx: heal`. */
  heal(target: Fighter, amount: number): number;
  /** The FIRE button greys out on the target's phone. */
  blind(target: Fighter, ms: number): void;
  /** Cannot move (can still shoot). */
  root(target: Fighter, ms: number): void;
  /** Absorb the next hit for `ms`. */
  guard(target: Fighter, ms: number): void;
  /** Send the next projectile that hits back to its owner for `ms`. */
  reflect(target: Fighter, ms: number): void;
  addTrap(trap: NewTrap): Trap;
  fx(payload: FxPayload): void;
}

/** Hooks an attack calls. Everything is optional: no hooks = a plain projectile. */
export interface EffectHooks {
  /**
   * The shot leaves the queue. Attacks that are not projectiles (cones, traps, walls, self effects) happen here.
   * Projectiles are spawned by the world from the attack's geometry, after this hook.
   */
  onFire?(ctx: EffectContext, fire: FireInfo): void;
  /** After damage was applied to `target`. Return 'keep' to pierce. */
  onHit?(ctx: EffectContext, projectile: Projectile, target: Fighter): 'keep' | void;
  /**
   * The projectile is gone, where it stopped: it hit someone, reached max range, or an obstacle, a wall or the
   * arena edge stopped it. Not called when its owner leaves the round. `projectile.hit` holds whom it hit.
   */
  onEnd?(ctx: EffectContext, projectile: Projectile): void;
  /** A laser or tornado tick hit `target` (after the damage). */
  onZoneHit?(ctx: EffectContext, zone: Zone, target: Fighter): void;
}

export type EffectParams = Readonly<Record<string, number>>;
/**
 * One effect = one small function: `effect.params` and the attack (for its geometry) from data/attacks.json in,
 * hooks out. Where the attack reaches is never an effect param: it lives in `attack.geometry`.
 */
export type EffectFactory = (params: EffectParams, attack: Attack) => EffectHooks;
