import type { Attack, AttackKind, ChannelGeometry, Character, DropType, FxPayload, ItemId, ProjectileGeometry, ShapeId, TrapType } from '@sb/shared';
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
  /** Ferris's `?`: the next projectile that hits is sent back until then. */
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
  /** Size multiplier for the body (Production Bug = 2). */
  scale: number;
  /** A server-driven enemy (Bug Swarm): walks at the nearest enemy and bites on contact. Null = a player. */
  npc: Npc | null;
  /** A creature a player called up (Py's snake): fights for its owner for a while. Always has `npc` too. Null = not one. */
  summon: Summon | null;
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

export interface Npc {
  contactDmg: number;
  /** Ms between two bites. */
  hitMs: number;
  nextHitAt: number;
}

export interface Summon {
  /** The player it fights for: its bites count as theirs. */
  ownerId: string;
  /** Server ms when it disappears. */
  until: number;
}

/** What `EffectContext.summon` needs to put a creature on the field. */
export interface NewSummon {
  x: number;
  z: number;
  /** Facing, radians. */
  rot: number;
  hp: number;
  /** Body radius, metres. */
  radiusM: number;
  /** Walking speed, m/s. */
  mps: number;
  /** Damage per bite and ms between two bites. */
  biteDmg: number;
  biteMs: number;
  lifeMs: number;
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
  /** Not a drawing but an item's shot. Its damage is flat: the owner's items do not change it. */
  kind?: 'rocket';
}

/**
 * An attack that stays on the field for a while: Idea's laser (`beam`), Air's tornado (`spin`), or just the
 * short-lived picture of an instant `cone` (Gopher's slash). Sent to the screen in `snapshot.projectiles`.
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

/** Something on the ground: Py's snake trap, Grip's wall. Shown in `snapshot.traps`. */
export interface Trap {
  id: string;
  type: TrapType;
  ownerId: string;
  x: number;
  z: number;
  /** Server ms when it disappears. */
  until: number;
  /** Trigger radius (0 = never triggers). */
  radius: number;
  dmg: number;
  /** Solid for fighters and projectiles. */
  wall: WallShape | null;
  /** An enemy of the owner touched the trigger radius. Return 'remove' to spend the trap. */
  onEnter?(ctx: EffectContext, trap: Trap, target: Fighter): 'remove' | void;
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
  /**
   * A creature with its own HP that walks at the owner's nearest enemy and bites it (the damage counts as the
   * owner's). Anyone who can hurt the owner can hurt it. It is gone after `lifeMs`, or with its owner.
   */
  summon(owner: Fighter, summon: NewSummon): Fighter;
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
