import type { Attack, AttackKind, Character, ShapeId } from '@sb/shared';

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
  poisons: Poison[];
  fire: FireState;
  nextShotAt: number;
  /** An aimed BURST clip that keeps emptying in its locked direction after release. */
  burst: { entry: LoadedEntry; angle: number } | null;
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
}

export interface Npc {
  contactDmg: number;
  /** Ms between two bites. */
  hitMs: number;
  nextHitAt: number;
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
  attack: Attack;
  hooks: EffectHooks;
  /** Fighters already hit by this pass, so a piercing projectile hits each one once. */
  hit: Set<string>;
  /** Boomerangs: on the way back to the owner. */
  returning: boolean;
}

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
  /** Move one loaded charge from one fighter's queue to another's. False when there was nothing to take. */
  stealCharge(from: Fighter, to: Fighter): boolean;
}

/** Hooks a projectile calls. Everything is optional: no hooks = a plain projectile. */
export interface EffectHooks {
  /** Every tick before the projectile moves (steering). */
  onTick?(ctx: EffectContext, projectile: Projectile, dtS: number): 'remove' | void;
  /** After damage was applied to `target`. Return 'keep' to pierce. */
  onHit?(ctx: EffectContext, projectile: Projectile, target: Fighter): 'keep' | void;
  /** At max range, an obstacle or the arena edge. Return 'keep' to stay alive. */
  onExpire?(ctx: EffectContext, projectile: Projectile): 'keep' | void;
}

export type EffectParams = Readonly<Record<string, number>>;
/** One effect = one small function: params from data/attacks.json in, hooks out. */
export type EffectFactory = (params: EffectParams) => EffectHooks;
