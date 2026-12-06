import type {
  Attack,
  ChannelGeometry,
  Character,
  FxPayload,
  GameData,
  Glyph,
  ItemId,
  MePayload,
  PlayerState,
  ProjectileGeometry,
  RankingEntry,
  ServerToScreen,
  ShapeId,
  Snapshot,
  SnapshotEnemy,
} from '@sb/shared';
import { HEAL_ORB, channelMs, fanAngles, reachOf } from '@sb/shared';
import { buildEffects } from '../effects';
import { NO_ITEMS, itemStats, orbHeal, rollItem, rollKillsToItem } from './items';
import {
  angleTo,
  clamp,
  closestOnSegment,
  lerp,
  rad,
  round2,
  segmentPointDistance,
  segmentSegmentDistance,
  turnToward,
  wrapAngle,
  closestOnShape,
  touchesShape,
} from './math';
import type {
  Drop,
  EffectContext,
  EffectHooks,
  Fighter,
  FireInfo,
  FireState,
  LoadedEntry,
  NewSummon,
  NewTrap,
  Projectile,
  Trap,
  Volley,
  Zone,
} from './types';

/** Bugs walk in from the arena edge: this share of the way from the centre to the edge. */
const NPC_SPAWN_RING = 0.95;

export interface WorldEvents {
  fx(payload: FxPayload): void;
  glyph(payload: ServerToScreen['glyph']): void;
}

export interface WorldOptions {
  data: GameData;
  /** Server ms at round start. */
  now: number;
  rng: () => number;
  events: WorldEvents;
}

export interface NewFighter {
  id: string;
  name: string;
  color: string;
  character: Character;
  /** Team modes. Default: free for all. */
  team?: number | null;
  /** Body size multiplier. Default 1. */
  scale?: number;
  /** Overrides `character.hp`. */
  maxHp?: number;
  /** A server-driven enemy: bites on contact, never respawns, is not a player. */
  npc?: { contactDmg: number; hitMs: number };
  /** A summoned creature (needs `npc`): where it appears, whom it fights for and until when. */
  summon?: { ownerId: string; until: number; x: number; z: number; rot: number };
}

/** A shove is applied in steps this long so it cannot jump through an obstacle. */
const PUSH_STEP_M = 0.25;
/** Float slack when comparing travelled distance with the range. */
const RANGE_EPSILON_M = 1e-9;
const SPAWN_RING = 0.65;
/** How long the screen shows an instant cone (Gopher's slash, Grip's slam). Picture only: the damage was dealt on fire. */
const CONE_FX_MS = 250;
/** A laser is traced in steps this long to find the first obstacle that stops it. */
const BEAM_STEP_M = 0.05;
const SPAWN_CANDIDATES = 8;
/** The `fx: stun` text of a knock-up. The big screen hops the fighter when it sees it. */
export const KNOCK_UP_TEXT = 'Knock-up!';

const idleFire = (): FireState => ({
  down: false,
  downAt: 0,
  aiming: false,
  aimAngle: 0,
  aimAt: 0,
  holdUsed: false,
  noHold: false,
  channeled: false,
});

/**
 * The authoritative round simulation: movement, loaded attacks, firing, projectiles, damage.
 * Pure state + `step(dt)`: no timers, no sockets. The caller owns the clock and the network.
 * All numbers come from `data/*.json`.
 */
export class World implements EffectContext {
  readonly fighters = new Map<string, Fighter>();
  readonly projectiles: Projectile[] = [];
  /** Py's snake traps and Grip's walls. */
  readonly traps: Trap[] = [];
  /** Bug Swarm: items flying to their owners and healing orbs on the ground. */
  readonly drops: Drop[] = [];
  /**
   * Bugs in the current wave / bugs in the first wave, set by the mode. The more bugs walk in, the more kills
   * the next item takes (`items.drops.spawnScaling`).
   */
  spawnScale = 1;
  /** How long a knocked-out player waits, set by the mode. Undefined = `event.timings.respawnMs`. */
  respawnMs: number | undefined;
  /** Lasers, tornadoes and slash pictures on the field right now. */
  readonly zones: Zone[] = [];
  now: number;

  private readonly data: GameData;
  private readonly rng: () => number;
  private readonly events: WorldEvents;
  private readonly effects: Map<string, EffectHooks>;
  private nextGlyph = 1;
  private nextProjectile = 1;
  private nextTrap = 1;
  private nextDrop = 1;
  private nextZone = 1;
  private nextSummon = 1;

  constructor(options: WorldOptions) {
    this.data = options.data;
    this.now = options.now;
    this.rng = options.rng;
    this.events = options.events;
    this.effects = buildEffects(options.data.attacks);
  }

  get playerRadiusM(): number {
    return this.data.event.arena.playerRadiusM;
  }

  // --- roster ---------------------------------------------------------------

  addFighter({ id, name, color, character, team = null, scale = 1, maxHp = character.hp, npc, summon }: NewFighter): Fighter {
    const fighter: Fighter = {
      id,
      name,
      color,
      character,
      x: 0,
      z: 0,
      rot: 0,
      hp: maxHp,
      maxHp,
      alive: true,
      respawnAt: 0,
      shieldUntil: 0,
      moveX: 0,
      moveZ: 0,
      loaded: [],
      boostUntil: 0,
      slowUntil: 0,
      slowPct: 0,
      stunUntil: 0,
      rootUntil: 0,
      blindedUntil: 0,
      guardUntil: 0,
      reflectUntil: 0,
      poisons: [],
      fire: idleFire(),
      nextShotAt: 0,
      queuedShot: null,
      burst: null,
      channel: null,
      kos: 0,
      deaths: 0,
      dmgDealt: 0,
      bestScore: 0,
      team,
      scale,
      npc: npc ? { ...npc, nextHitAt: 0 } : null,
      summon: summon ? { ownerId: summon.ownerId, until: summon.until } : null,
      items: new Map(),
      stats: NO_ITEMS,
      baseMaxHp: maxHp,
      bugKills: 0,
      killsToItem: 0,
      stillSince: this.now,
      nextRegenAt: 0,
      nextRocketAt: 0,
    };
    this.fighters.set(id, fighter);
    if (summon) {
      fighter.x = summon.x;
      fighter.z = summon.z;
      fighter.rot = summon.rot;
      this.resolve(fighter);
    } else {
      this.spawn(fighter);
    }
    return fighter;
  }

  removeFighter(id: string): void {
    this.fighters.delete(id);
    for (const fighter of this.fighters.values()) if (fighter.summon?.ownerId === id) this.fighters.delete(fighter.id);
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      if (this.projectiles[i]?.ownerId === id) this.projectiles.splice(i, 1);
    }
    for (let i = this.traps.length - 1; i >= 0; i -= 1) {
      if (this.traps[i]?.ownerId === id) this.traps.splice(i, 1);
    }
    for (let i = this.drops.length - 1; i >= 0; i -= 1) {
      if (this.drops[i]?.ownerId === id) this.drops.splice(i, 1);
    }
    for (let i = this.zones.length - 1; i >= 0; i -= 1) {
      if (this.zones[i]?.ownerId === id) this.zones.splice(i, 1);
    }
  }

  fighter(id: string): Fighter | undefined {
    return this.fighters.get(id);
  }

  /** Everyone alive the owner can hurt: all others in a free for all, the other team in team modes. */
  enemiesOf(ownerId: string): Fighter[] {
    const self = this.fighters.get(ownerId);
    const team = self?.team ?? null;
    // A summoned creature is on its owner's side: neither hurts the other, nor the owner's other creatures.
    const side = self?.summon?.ownerId ?? ownerId;
    const out: Fighter[] = [];
    for (const fighter of this.fighters.values()) {
      if (!fighter.alive || (fighter.summon?.ownerId ?? fighter.id) === side) continue;
      if (team !== null && fighter.team === team) continue; // friendly fire is off
      out.push(fighter);
    }
    return out;
  }

  alliesOf(ownerId: string): Fighter[] {
    const team = this.fighters.get(ownerId)?.team ?? null;
    if (team === null) return [];
    return [...this.fighters.values()].filter((f) => f.id !== ownerId && f.alive && f.team === team);
  }

  /** The people in the round (no server-driven enemies, no summoned creatures). */
  players(): Fighter[] {
    return [...this.fighters.values()].filter((fighter) => !fighter.npc);
  }

  /** Server-driven enemies (bugs, dummies). Not the creatures a player summoned. */
  npcs(): Fighter[] {
    return [...this.fighters.values()].filter((fighter) => fighter.npc && !fighter.summon);
  }

  /** Summoned creatures, oldest first. With `ownerId`: only that player's. */
  summons(ownerId?: string): Fighter[] {
    return [...this.fighters.values()].filter((f) => f.summon && (ownerId === undefined || f.summon.ownerId === ownerId));
  }

  radiusOf(fighter: Fighter): number {
    return this.data.event.arena.playerRadiusM * fighter.scale;
  }

  targetShape(fighter: Fighter): ShapeId {
    return this.now < fighter.boostUntil ? fighter.character.boost : fighter.character.base;
  }

  // --- intents from the phone ----------------------------------------------

  setInput(id: string, x: number, y: number): void {
    const fighter = this.fighters.get(id);
    if (!fighter) return;
    fighter.moveX = x;
    fighter.moveZ = y;
  }

  /**
   * A scored drawing. Loads the attack (or fizzles) and tells the screen.
   * Returns true when something was loaded.
   */
  load(id: string, glyph: Glyph, shape: ShapeId, score: number, fizzle: boolean): boolean {
    const fighter = this.fighters.get(id);
    if (!fighter) return false;
    fighter.bestScore = Math.max(fighter.bestScore, score);
    if (fizzle) {
      this.events.fx({ type: 'fizzle', x: fighter.x, z: fighter.z, playerId: id, text: 'Syntax error!' });
      return false;
    }

    const attack = this.data.attacks[shape];
    const { scoring, difficulty } = this.data.event;
    const { fizzleBelow, perfectAt } = scoring.difficulties[difficulty];
    const accuracy = clamp((score - fizzleBelow) / (100 - fizzleBelow), 0, 1);
    const perfect = score >= perfectAt;
    const dmg = lerp(attack.dmg.min, attack.dmg.max, accuracy) * (perfect ? 1 + scoring.perfectBonus : 1);

    const glyphId = `g${this.nextGlyph}`;
    const per = this.data.event.drawing.ammoMultiplier; // shots per drawing, see the schema
    const maxCharges = attack.charges * per;
    const shotsOf = (n: number) => Array.from({ length: n }, () => ({ glyphId, dmg }));
    if (attack.kind === 'stack') {
      const entry = fighter.loaded.find((e) => e.shape === shape && e.kind === 'stack' && e.maxCharges === maxCharges);
      if (entry) {
        if (entry.shots.length >= entry.maxCharges) return false; // stack is full
        entry.shots.push(...shotsOf(Math.min(per, entry.maxCharges - entry.shots.length)));
      } else {
        if (fighter.loaded.length >= fighter.character.maxLoaded) return false;
        fighter.loaded.push({ shape, kind: 'stack', maxCharges, shots: shotsOf(per) });
      }
    } else {
      if (fighter.loaded.length >= fighter.character.maxLoaded) return false;
      fighter.loaded.push({ shape, kind: 'burst', maxCharges, shots: shotsOf(maxCharges) });
    }

    this.nextGlyph += 1;
    this.events.glyph({ id: glyphId, playerId: id, glyph, shape, color: fighter.color });
    if (perfect) {
      this.events.fx({ type: 'perfect', x: fighter.x, z: fighter.z, playerId: id, text: '0 warnings!' });
    }
    return true;
  }

  fireDown(id: string): void {
    const fighter = this.fighters.get(id);
    if (!fighter || !fighter.alive) return;
    fighter.fire = { ...idleFire(), down: true, downAt: this.now };
  }

  aim(id: string, angle: number): void {
    const fire = this.fighters.get(id)?.fire;
    if (!fire || !fire.down) return;
    fire.aiming = true;
    fire.aimAngle = wrapAngle(angle);
    fire.aimAt = this.now;
  }

  /** `angle` present = aimed release, absent = tap or the end of a hold. */
  fireUp(id: string, angle?: number): void {
    const fighter = this.fighters.get(id);
    if (!fighter) return;
    const { holdUsed, down, channeled } = fighter.fire;
    fighter.fire = idleFire();
    // A release without a press (a dropped socket, a press from before a respawn) fires nothing.
    if (!fighter.alive || !down) return;
    // A held laser or tornado: letting go only stops steering; the charge that is on finishes by itself.
    if (channeled) return;

    if (angle === undefined) {
      if (!holdUsed) this.request(fighter, null); // tap: one shot, auto-aim
      return;
    }
    const direction = wrapAngle(angle);
    const front = fighter.loaded[0];
    if (front?.kind === 'burst') {
      fighter.burst = { entry: front, angle: direction }; // the whole clip, emptied in step()
      this.shoot(fighter, direction);
      return;
    }
    this.request(fighter, direction);
  }

  /**
   * One shot the player asked for, fired right now (not on the next tick). If the attack is still cooling
   * down, the shot is remembered for `bufferMs` and leaves the moment it can.
   */
  private request(fighter: Fighter, angle: number | null): void {
    const cooling = this.shoot(fighter, angle) === 'cooldown';
    fighter.queuedShot = cooling ? { angle, until: this.now + this.data.event.fire.bufferMs } : null;
  }

  // --- simulation -----------------------------------------------------------

  step(dtMs: number): void {
    this.now += dtMs;
    const dtS = dtMs / 1000;
    for (const fighter of this.fighters.values()) {
      if (!fighter.alive) {
        if (fighter.npc) this.fighters.delete(fighter.id); // a squashed bug is gone for good
        else if (this.now >= fighter.respawnAt) this.spawn(fighter);
        continue;
      }
      if (fighter.summon && (this.now >= fighter.summon.until || !this.fighters.get(fighter.summon.ownerId)?.alive)) {
        this.fighters.delete(fighter.id); // its time is up, or its owner was knocked out
        continue;
      }
      this.tickPoison(fighter);
      if (!fighter.alive) continue;
      if (fighter.npc) this.steerNpc(fighter);
      else this.tickItems(fighter);
      this.move(fighter, dtS);
      this.autoFire(fighter, dtS);
    }
    this.stepDrops(dtS);
    this.stepTraps();
    this.stepZones();
    this.stepProjectiles(dtS);
  }

  /** A bug walks straight at the nearest enemy and bites when it touches. No pathfinding: obstacles just slide it. */
  private steerNpc(fighter: Fighter): void {
    const npc = fighter.npc;
    if (!npc) return;
    let target: Fighter | undefined;
    let nearest = Infinity;
    for (const enemy of this.enemiesOf(fighter.id)) {
      const distance = Math.hypot(enemy.x - fighter.x, enemy.z - fighter.z);
      if (distance < nearest) {
        nearest = distance;
        target = enemy;
      }
    }
    if (!target) {
      fighter.moveX = fighter.moveZ = 0;
      return;
    }
    const reach = this.radiusOf(fighter) + this.radiusOf(target);
    if (nearest <= reach * 1.1) {
      fighter.moveX = fighter.moveZ = 0;
      fighter.rot = angleTo(fighter.x, fighter.z, target.x, target.z);
      if (this.now >= npc.nextHitAt && this.now >= fighter.stunUntil) {
        npc.nextHitAt = this.now + npc.hitMs;
        this.damage(target, npc.contactDmg, fighter.summon?.ownerId ?? fighter.id); // a summon bites for its owner
      }
      return;
    }
    fighter.moveX = (target.x - fighter.x) / nearest;
    fighter.moveZ = (target.z - fighter.z) / nearest;
  }

  private spawn(fighter: Fighter): void {
    const { arena, timings } = this.data.event;
    const radius = this.radiusOf(fighter);
    if (fighter.npc) {
      const angle = this.rng() * Math.PI * 2;
      // A point on the rectangle's outline, pulled in a little.
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const reach = Math.min(arena.halfWidthM / Math.abs(cos || 1e-9), arena.halfDepthM / Math.abs(sin || 1e-9));
      fighter.x = cos * reach * NPC_SPAWN_RING;
      fighter.z = sin * reach * NPC_SPAWN_RING;
      fighter.rot = angleTo(fighter.x, fighter.z, 0, 0);
      this.resolve(fighter);
      return;
    }
    // Try a few spots on a ring and take the one farthest from everyone else.
    let best = { x: 0, z: 0, score: -1 };
    const base = this.rng() * Math.PI * 2;
    for (let i = 0; i < SPAWN_CANDIDATES; i += 1) {
      const angle = base + (i / SPAWN_CANDIDATES) * Math.PI * 2;
      const x = Math.cos(angle) * arena.halfWidthM * SPAWN_RING;
      const z = Math.sin(angle) * arena.halfDepthM * SPAWN_RING;
      if ([...arena.obstacles, ...arena.water].some((shape) => touchesShape(shape, x, z, radius))) continue;
      // Far from the people who can hurt you; teammates do not count.
      let nearest = Infinity;
      for (const other of this.enemiesOf(fighter.id)) nearest = Math.min(nearest, Math.hypot(other.x - x, other.z - z));
      if (nearest === Infinity) nearest = 0;
      if (nearest > best.score) best = { x, z, score: nearest };
    }
    fighter.x = best.x;
    fighter.z = best.z;
    fighter.rot = angleTo(best.x, best.z, 0, 0); // face the centre
    fighter.hp = fighter.maxHp;
    fighter.alive = true;
    fighter.shieldUntil = this.now + timings.spawnShieldMs;
    fighter.slowUntil = fighter.stunUntil = fighter.rootUntil = fighter.blindedUntil = 0;
    fighter.guardUntil = fighter.reflectUntil = 0;
    fighter.poisons = [];
    fighter.fire = idleFire();
    fighter.burst = null;
    fighter.queuedShot = null;
    fighter.stillSince = this.now;
  }

  private move(fighter: Fighter, dtS: number): void {
    if (this.now < fighter.stunUntil || this.now < fighter.rootUntil) return;
    let { moveX: x, moveZ: z } = fighter;
    const magnitude = Math.hypot(x, z);
    if (magnitude < 0.05) return;
    if (magnitude > 1) {
      x /= magnitude;
      z /= magnitude;
    }
    const slow = this.now < fighter.slowUntil ? 1 - fighter.slowPct : 1;
    const speed = this.data.event.arena.moveSpeedMps * fighter.character.speed * slow * fighter.stats.speedMult;
    fighter.rot = Math.atan2(z, x);
    fighter.x += x * speed * dtS;
    fighter.z += z * speed * dtS;
    this.resolve(fighter);
  }

  /** Keep a fighter inside the arena and out of obstacles. Returns true if it had to be moved. */
  private resolve(fighter: Fighter): boolean {
    const { arena } = this.data.event;
    const radius = this.radiusOf(fighter);
    let blocked = false;
    // Water stops feet the same way rock does; only shots tell them apart.
    for (const shape of [...arena.obstacles, ...arena.water]) {
      const near = closestOnShape(shape, fighter.x, fighter.z);
      const dx = fighter.x - near.x;
      const dz = fighter.z - near.z;
      const distance = Math.hypot(dx, dz);
      const min = shape.radiusM + radius;
      if (distance >= min) continue;
      blocked = true;
      if (distance === 0) {
        fighter.x = near.x + min;
      } else {
        fighter.x = near.x + (dx / distance) * min;
        fighter.z = near.z + (dz / distance) * min;
      }
    }
    for (const trap of this.traps) {
      const wall = trap.wall;
      if (!wall) continue;
      const near = closestOnSegment(wall.ax, wall.az, wall.bx, wall.bz, fighter.x, fighter.z);
      const dx = fighter.x - near.x;
      const dz = fighter.z - near.z;
      const distance = Math.hypot(dx, dz);
      const min = wall.halfThickness + radius;
      if (distance >= min) continue;
      blocked = true;
      const nx = distance === 0 ? wall.nx : dx / distance;
      const nz = distance === 0 ? wall.nz : dz / distance;
      fighter.x = near.x + nx * min;
      fighter.z = near.z + nz * min;
    }
    const limitX = arena.halfWidthM - radius;
    const limitZ = arena.halfDepthM - radius;
    if (Math.abs(fighter.x) > limitX) {
      blocked = true;
      fighter.x = Math.sign(fighter.x) * limitX;
    }
    if (Math.abs(fighter.z) > limitZ) {
      blocked = true;
      fighter.z = Math.sign(fighter.z) * limitZ;
    }
    return blocked;
  }

  private autoFire(fighter: Fighter, dtS: number): void {
    const { fire } = fighter;
    const { holdMs, aimTimeoutMs } = this.data.event.fire;

    if (fighter.channel && !this.zones.includes(fighter.channel)) fighter.channel = null;
    if (this.holdChannel(fighter, holdMs, dtS)) return;

    if (fire.aiming && this.now - fire.aimAt > aimTimeoutMs) {
      fire.aiming = false; // the drag stopped: the indicator goes away and release counts as a tap
      fire.noHold = true;
    }
    // Tap-and-hold: BURST auto-fires with auto-aim. STACK keeps waiting for the release.
    if (fire.down && !fire.aiming && !fire.noHold && this.now - fire.downAt >= holdMs) {
      if (fighter.loaded[0]?.kind === 'burst' && this.shoot(fighter, null) === 'fired') fire.holdUsed = true;
    }
    // A tap or aimed shot that arrived during the cooldown.
    const queued = fighter.queuedShot;
    if (queued && (this.now > queued.until || this.shoot(fighter, queued.angle) !== 'cooldown')) fighter.queuedShot = null;
    // An aimed clip keeps emptying in its locked direction.
    if (fighter.burst) {
      if (fighter.loaded[0] !== fighter.burst.entry) fighter.burst = null;
      else this.shoot(fighter, fighter.burst.angle);
    }
  }

  /**
   * Lasers and tornadoes are held, not tapped. While FIRE is down and the front attack is a `beam` or `spin`:
   * it starts as soon as the player drags (in the drag direction) or has held for `holdMs` (auto-aim); a laser
   * turns with the drag (`turnRateDeg`); and when one charge ends the next one starts at once, until FIRE is
   * released or the attack runs out. A quick tap still fires one whole charge (fireUp). True = this press is
   * a held channel, so the usual tap / hold / buffered-shot rules do not apply to it.
   */
  private holdChannel(fighter: Fighter, holdMs: number, dtS: number): boolean {
    const { fire } = fighter;
    if (!fire.down) return false;
    const active = fighter.channel;
    if (active?.geometry?.type === 'beam' && fire.aiming) {
      const turn = rad(active.geometry.turnRateDeg ?? 360) * dtS;
      const delta = wrapAngle(fire.aimAngle - active.angle);
      active.angle = wrapAngle(active.angle + Math.max(-turn, Math.min(turn, delta)));
      fighter.rot = active.angle;
    }
    if (active) return fire.channeled;
    const front = fighter.loaded[0];
    const type = front ? this.data.attacks[front.shape].geometry.type : null;
    if (type !== 'beam' && type !== 'spin') return fire.channeled;
    const wants = fire.channeled || fire.aiming || (!fire.noHold && this.now - fire.downAt >= holdMs);
    if (!wants) return false;
    const angle = fire.aiming ? fire.aimAngle : fire.channeled ? fighter.rot : null;
    if (this.shoot(fighter, angle) === 'fired') {
      fire.channeled = true;
      fire.holdUsed = true;
      fighter.queuedShot = null;
    }
    return fire.channeled;
  }

  /**
   * Fire one shot from the front of the queue. `angle` null = soft auto-aim.
   * 'cooldown' = it will be possible in a moment (`intervalMs`); 'no' = nothing loaded, blinded, stunned or dead.
   */
  private shoot(fighter: Fighter, angle: number | null): 'fired' | 'cooldown' | 'no' {
    if (!fighter.alive || this.now < fighter.blindedUntil || this.now < fighter.stunUntil) return 'no';
    if (fighter.loaded.length === 0) return 'no';
    if (this.now < fighter.nextShotAt) return 'cooldown';
    const entry = fighter.loaded[0];
    const shot = entry?.shots.shift();
    if (!entry || !shot) return 'no';
    if (entry.shots.length === 0) {
      fighter.loaded.shift();
      if (fighter.burst?.entry === entry) fighter.burst = null;
    }

    const attack = this.data.attacks[entry.shape];
    const direction = angle ?? this.autoAim(fighter, attack);
    fighter.rot = direction;
    fighter.nextShotAt = this.now + attack.intervalMs * fighter.stats.intervalMult;

    const fire: FireInfo = { owner: fighter, shape: entry.shape, glyphId: shot.glyphId, attack, angle: direction, dmg: shot.dmg };
    this.hooksOf(entry.shape).onFire?.(this, fire); // cones, traps, walls, self effects happen here
    const { geometry } = attack;
    if (geometry.type === 'projectile') {
      const volley: Volley = { angle: direction, shoved: new Set() };
      for (const pellet of fanAngles(geometry, direction)) this.spawnProjectile(fire, geometry, pellet, volley);
    } else if (geometry.type === 'beam' || geometry.type === 'spin') {
      // Held: no other shot until the laser or tornado is over.
      fighter.nextShotAt = Math.max(fighter.nextShotAt, this.now + channelMs(geometry));
      fighter.channel = this.spawnZone(fire, geometry);
    } else if (geometry.type === 'cone') {
      this.spawnZone(fire, null); // the slash or slam already hit in onFire; this is only its picture
    }
    return 'fired';
  }

  /**
   * A laser, a tornado, or (geometry null) the short picture of a cone. A laser or tornado hits at once,
   * then every `tickMs` until its ticks run out.
   */
  private spawnZone(fire: FireInfo, geometry: ChannelGeometry | null): Zone {
    const { owner } = fire;
    const zone: Zone = {
      id: `z${this.nextZone++}`,
      glyphId: fire.glyphId,
      shape: fire.shape,
      ownerId: owner.id,
      geometry,
      angle: fire.angle,
      x: owner.x,
      z: owner.z,
      until: this.now + (geometry ? channelMs(geometry) : CONE_FX_MS),
      nextTickAt: this.now,
      ticksLeft: geometry ? geometry.ticks : 0,
      dmg: fire.dmg,
      hooks: this.hooksOf(fire.shape),
    };
    this.zones.push(zone);
    this.placeZone(zone, owner);
    this.tickZone(zone, owner);
    return zone;
  }

  /** Lasers and tornadoes follow their owner and hit on every tick. They stop when the owner dies or is stunned. */
  private stepZones(): void {
    for (let i = this.zones.length - 1; i >= 0; i -= 1) {
      const zone = this.zones[i] as Zone;
      const owner = this.fighters.get(zone.ownerId);
      const broken = !owner || !owner.alive || (zone.geometry !== null && this.now < owner.stunUntil);
      if (!owner || broken) {
        this.zones.splice(i, 1);
        continue;
      }
      this.placeZone(zone, owner);
      this.tickZone(zone, owner);
      if (this.now >= zone.until && zone.ticksLeft === 0) this.zones.splice(i, 1);
    }
  }

  /** Every tick that is due. */
  private tickZone(zone: Zone, owner: Fighter): void {
    const g = zone.geometry;
    if (!g) return;
    while (zone.ticksLeft > 0 && this.now >= zone.nextTickAt) {
      zone.ticksLeft -= 1;
      zone.nextTickAt += g.tickMs;
      for (const target of this.enemiesOf(owner.id)) {
        if (!this.zoneTouches(zone, owner, target)) continue;
        const dealt = this.damage(target, zone.dmg, owner.id);
        if (dealt > 0 || !target.alive) zone.hooks.onZoneHit?.(this, zone, target);
      }
    }
  }

  /** Where the screen draws the zone: the owner's centre, or the far end of a laser. */
  private placeZone(zone: Zone, owner: Fighter): void {
    if (zone.geometry?.type === 'beam') {
      const end = this.beamEnd(owner.x, owner.z, zone.angle, zone.geometry.rangeM);
      zone.x = end.x;
      zone.z = end.z;
    } else {
      zone.x = owner.x;
      zone.z = owner.z;
    }
  }

  private zoneTouches(zone: Zone, owner: Fighter, target: Fighter): boolean {
    const g = zone.geometry;
    const body = this.radiusOf(target);
    if (g?.type === 'beam') {
      return segmentPointDistance(owner.x, owner.z, zone.x, zone.z, target.x, target.z) <= g.widthM / 2 + body;
    }
    if (g?.type === 'spin') return Math.hypot(target.x - owner.x, target.z - owner.z) <= g.radiusM + body;
    return false;
  }

  /** A laser from (x, z) along `angle`: it stops at `rangeM`, the first obstacle, a placed wall or the arena edge. */
  beamEnd(x: number, z: number, angle: number, rangeM: number): { x: number; z: number } {
    const { arena } = this.data.event;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    let reached = 0;
    for (let d = BEAM_STEP_M; d <= rangeM + 1e-9; d += BEAM_STEP_M) {
      const px = x + dx * d;
      const pz = z + dz * d;
      const blocked =
        Math.abs(px) > arena.halfWidthM ||
        Math.abs(pz) > arena.halfDepthM ||
        arena.obstacles.some((shape) => touchesShape(shape, px, pz, 0)) ||
        this.traps.some(({ wall }) => wall !== null && segmentPointDistance(wall.ax, wall.az, wall.bx, wall.bz, px, pz) < wall.halfThickness);
      if (blocked) return { x: x + dx * reached, z: z + dz * reached };
      reached = d;
    }
    return { x: x + dx * rangeM, z: z + dz * rangeM };
  }

  private hooksOf(shape: ShapeId): EffectHooks {
    return this.effects.get(shape) ?? {};
  }

  /**
   * Nearest enemy the attack can really reach (its geometry) inside the cone around the facing direction,
   * else straight ahead.
   */
  private autoAim(fighter: Fighter, attack: Attack): number {
    const half = rad(this.data.event.fire.autoAimConeDeg) / 2;
    let best = fighter.rot;
    let nearest = Infinity;
    for (const enemy of this.enemiesOf(fighter.id)) {
      const distance = Math.hypot(enemy.x - fighter.x, enemy.z - fighter.z);
      if (distance > reachOf(attack.geometry, this.radiusOf(enemy)) || distance >= nearest) continue;
      const direction = angleTo(fighter.x, fighter.z, enemy.x, enemy.z);
      if (Math.abs(wrapAngle(direction - fighter.rot)) > half) continue;
      if (!this.lineOfSight(fighter.x, fighter.z, enemy.x, enemy.z)) continue; // behind a wall: not a target
      nearest = distance;
      best = direction;
    }
    return best;
  }

  private stepProjectiles(dtS: number): void {
    const { arena } = this.data.event;
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.projectiles[i] as Projectile;
      let alive = this.steer(p, dtS);
      const fromX = p.x;
      const fromZ = p.z;

      if (alive) this.applySpeedCurve(p);
      if (alive) {
        // The last step stops exactly at max range, so a shot never reaches past its geometry.
        const distance = Math.min(p.speed * dtS, p.range - p.travelled);
        p.x += Math.cos(p.angle) * distance;
        p.z += Math.sin(p.angle) * distance;
        p.travelled += distance;

        for (const target of this.enemiesOf(p.ownerId)) {
          if (p.hit.has(target.id)) continue;
          const gap = segmentPointDistance(fromX, fromZ, p.x, p.z, target.x, target.z);
          if (gap > p.radius + this.radiusOf(target)) continue;
          if (this.now < target.reflectUntil) {
            this.reflectProjectile(p, target);
            break;
          }
          p.hit.add(target.id);
          const dealt = this.damage(target, p.dmg, p.ownerId, true, p.kind !== undefined);
          // A spawn-shielded target stops the shot but takes nothing: no bonus effect either.
          const keep = dealt > 0 || !target.alive ? p.hooks.onHit?.(this, p, target) : undefined;
          if (keep !== 'keep') {
            alive = this.bounce(p); // Py's snake jumps on to the next target; everything else ends here
            break;
          }
        }
      }

      if (alive) {
        // A returning boomerang flies home through obstacles so it can never get stuck.
        const blocked =
          !p.returning &&
          (Math.abs(p.x) > arena.halfWidthM ||
            Math.abs(p.z) > arena.halfDepthM ||
            arena.obstacles.some((shape) => touchesShape(shape, p.x, p.z, p.radius)) ||
            this.hitsWall(fromX, fromZ, p));
        if (blocked || p.travelled >= p.range - RANGE_EPSILON_M) alive = this.turnBack(p);
      }
      if (this.now >= p.until) alive = false; // its lifetime is over (`geometry.lifeMs`)

      if (!alive) {
        this.projectiles.splice(i, 1);
        p.hooks.onEnd?.(this, p);
      }
    }
  }

  /**
   * Homing and the boomerang's way home, from the attack's geometry. Returns false when the projectile is done
   * (a returning boomerang was caught, or its owner is gone).
   */
  private steer(p: Projectile, dtS: number): boolean {
    if (p.returning) {
      const owner = this.fighters.get(p.ownerId);
      if (!owner || !owner.alive) return false;
      const distance = Math.hypot(owner.x - p.x, owner.z - p.z);
      if (distance <= this.radiusOf(owner) + p.speed * dtS) return false; // caught
      p.angle = angleTo(p.x, p.z, owner.x, owner.z);
      return true;
    }
    const { homing } = p.geometry;
    if (!homing) return true;
    const halfFov = homing.fovDeg === undefined ? Math.PI : rad(homing.fovDeg) / 2;
    let target: Fighter | undefined;
    let best = homing.seekRangeM;
    for (const enemy of this.enemiesOf(p.ownerId)) {
      const distance = Math.hypot(enemy.x - p.x, enemy.z - p.z);
      if (distance > best || p.hit.has(enemy.id)) continue; // a bouncing snake leaves whoever it already bit
      // It only chases what it can see: in front of it, not behind an obstacle.
      if (Math.abs(wrapAngle(angleTo(p.x, p.z, enemy.x, enemy.z) - p.angle)) > halfFov) continue;
      if (!this.lineOfSight(p.x, p.z, enemy.x, enemy.z)) continue;
      best = distance;
      target = enemy;
    }
    if (target) p.angle = turnToward(p.angle, angleTo(p.x, p.z, target.x, target.z), rad(homing.turnRateDeg) * dtS);
    return true;
  }

  /**
   * `geometry.bounces`: after a hit the projectile turns straight to the nearest enemy it has not hit yet and can
   * see, and gets a fresh range for the way there. False when it has no bounce left or nobody to jump to.
   */
  private bounce(p: Projectile): boolean {
    if (p.bouncesLeft <= 0) return false;
    let target: Fighter | undefined;
    const reach = p.geometry.bounceRangeM ?? p.geometry.homing?.seekRangeM ?? p.geometry.rangeM;
    let best = reach;
    for (const enemy of this.enemiesOf(p.ownerId)) {
      if (p.hit.has(enemy.id)) continue;
      const distance = Math.hypot(enemy.x - p.x, enemy.z - p.z);
      if (distance > best || !this.lineOfSight(p.x, p.z, enemy.x, enemy.z)) continue;
      best = distance;
      target = enemy;
    }
    if (!target) return false;
    p.bouncesLeft -= 1;
    p.angle = angleTo(p.x, p.z, target.x, target.z);
    p.travelled = 0;
    p.range = reach;
    return true;
  }

  /** Max range, an obstacle or the arena edge. A boomerang turns for home once; everything else is gone. */
  private turnBack(p: Projectile): boolean {
    const { returnSpeedMps } = p.geometry;
    if (p.returning || returnSpeedMps === undefined) return false;
    p.returning = true;
    p.speed = returnSpeedMps;
    p.turnedAtM = p.travelled;
    p.range = Infinity;
    p.hit.clear(); // the return pass can hit the same enemy again
    return true;
  }

  /**
   * Boomerang feel (`geometry.turnMinSpeedPct`): fast out of the hand, braking to almost nothing at max range,
   * then speeding up on the way home. Speed = top * sqrt(share of the way left / done): position over time is
   * an upside-down parabola, like a real throw.
   */
  private applySpeedCurve(p: Projectile): void {
    const { turnMinSpeedPct: min, rangeM, speedMps, returnSpeedMps } = p.geometry;
    if (min === undefined) return;
    if (!p.returning) {
      p.speed = speedMps * Math.max(min, Math.sqrt(Math.max(0, 1 - p.travelled / rangeM)));
    } else if (returnSpeedMps !== undefined) {
      const back = (p.travelled - p.turnedAtM) / Math.max(rangeM, 0.001);
      p.speed = returnSpeedMps * Math.max(min, Math.sqrt(Math.min(1, back)));
    }
  }

  /** Nothing solid (an obstacle or a placed wall) between two points: a shot from a to b would get through. */
  lineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
    const { obstacles } = this.data.event.arena;
    for (const shape of obstacles) {
      if (segmentSegmentDistance(ax, az, bx, bz, shape.x, shape.z, shape.toX ?? shape.x, shape.toZ ?? shape.z) < shape.radiusM) return false;
    }
    return !this.traps.some(
      ({ wall }) => wall !== null && segmentSegmentDistance(ax, az, bx, bz, wall.ax, wall.az, wall.bx, wall.bz) < wall.halfThickness,
    );
  }

  /** A projectile path from (fromX, fromZ) to its position crosses a wall. */
  private hitsWall(fromX: number, fromZ: number, p: Projectile): boolean {
    return this.traps.some(
      ({ wall }) =>
        wall !== null &&
        segmentSegmentDistance(fromX, fromZ, p.x, p.z, wall.ax, wall.az, wall.bx, wall.bz) < wall.halfThickness + p.radius,
    );
  }

  /** Ferris's `?`: the projectile now belongs to the reflector and flies back at its old owner, full damage. */
  private reflectProjectile(p: Projectile, reflector: Fighter): void {
    reflector.reflectUntil = 0; // one projectile only
    const shooter = this.fighters.get(p.ownerId);
    p.angle =
      shooter && shooter.alive ? angleTo(reflector.x, reflector.z, shooter.x, shooter.z) : wrapAngle(p.angle + Math.PI);
    p.ownerId = reflector.id;
    p.x = reflector.x;
    p.z = reflector.z;
    p.travelled = 0;
    p.returning = false;
    p.speed = p.geometry.speedMps;
    p.range = p.geometry.rangeM;
    p.hit.clear();
    this.events.fx({ type: 'reflect', x: round2(reflector.x), z: round2(reflector.z), playerId: reflector.id });
  }

  // --- items (Bug Swarm drops) ------------------------------------------------

  /**
   * Every player has their own count: an item after `killsMin`..`killsMax` squashed bugs (more as the waves
   * grow), and it can only go to them. So nobody can take somebody else's item.
   */
  private onBugSquashed(killer: Fighter, bug: Fighter): void {
    const { drops } = this.data.items;
    if (killer.killsToItem === 0) killer.killsToItem = rollKillsToItem(drops, this.spawnScale, this.rng);
    killer.bugKills += 1;
    if (killer.bugKills >= killer.killsToItem) {
      killer.bugKills = 0;
      killer.killsToItem = rollKillsToItem(drops, this.spawnScale, this.rng);
      const count = this.rng() < killer.stats.doubleDropChance ? 2 : 1;
      for (let i = 0; i < count; i += 1) {
        this.drops.push({
          id: `d${this.nextDrop++}`,
          type: rollItem(this.data.items.items, this.rng),
          x: bug.x + (i === 0 ? 0 : 0.8),
          z: bug.z,
          ownerId: killer.id,
          magnetAt: this.now + drops.magnetDelayMs,
          until: Infinity,
        });
      }
    }
    if (killer.stats.orbChance > 0 && this.rng() < killer.stats.orbChance) {
      this.drops.push({
        id: `d${this.nextDrop++}`,
        type: HEAL_ORB,
        x: bug.x,
        z: bug.z,
        ownerId: null,
        magnetAt: Infinity,
        until: this.now + drops.orbLifetimeMs,
      });
    }
  }

  /** Give a player one copy of an item. */
  giveItem(fighter: Fighter, id: ItemId): void {
    fighter.items.set(id, (fighter.items.get(id) ?? 0) + 1);
    fighter.stats = itemStats(this.data.items.items, fighter.items);
    // An apple raises max HP and fills the new part.
    const maxHp = Math.round(fighter.baseMaxHp * fighter.stats.maxHpMult);
    if (fighter.alive) fighter.hp += Math.max(0, maxHp - fighter.maxHp);
    fighter.maxHp = maxHp;
    const { name } = this.data.items.items[id];
    this.events.fx({ type: 'pickup', x: round2(fighter.x), z: round2(fighter.z), playerId: fighter.id, text: `+ ${name}` });
  }

  private stepDrops(dtS: number): void {
    const { drops } = this.data.items;
    for (let i = this.drops.length - 1; i >= 0; i -= 1) {
      const drop = this.drops[i] as Drop;
      let taken = false;
      if (drop.type === HEAL_ORB) {
        taken = this.now >= drop.until;
        for (const player of this.fighters.values()) {
          if (taken) break;
          if (player.npc || !player.alive || player.hp >= player.maxHp) continue; // left for someone who needs it
          if (Math.hypot(player.x - drop.x, player.z - drop.z) > drops.orbRadiusM + this.radiusOf(player)) continue;
          this.heal(player, orbHeal(this.data.items.items, player.maxHp));
          taken = true;
        }
      } else {
        const owner = drop.ownerId === null ? undefined : this.fighters.get(drop.ownerId);
        if (!owner) taken = true; // they left the round
        else if (owner.alive && this.now >= drop.magnetAt) {
          const distance = Math.hypot(owner.x - drop.x, owner.z - drop.z);
          const step = drops.magnetSpeedMps * dtS;
          if (distance <= this.radiusOf(owner) + step) {
            this.giveItem(owner, drop.type);
            taken = true;
          } else {
            drop.x += ((owner.x - drop.x) / distance) * step;
            drop.z += ((owner.z - drop.z) / distance) * step;
          }
        }
      }
      if (taken) this.drops.splice(i, 1);
    }
  }

  /** Items that act on their own every tick: the tent's regeneration and the rocket. */
  private tickItems(fighter: Fighter): void {
    if (Math.hypot(fighter.moveX, fighter.moveZ) >= 0.05) fighter.stillSince = this.now;
    const { regen, rocket } = fighter.stats;
    if (regen && this.now - fighter.stillSince >= regen.stillMs && this.now >= fighter.nextRegenAt) {
      fighter.nextRegenAt = this.now + regen.tickMs;
      if (fighter.hp < fighter.maxHp) this.heal(fighter, regen.hp);
    }
    if (rocket && this.now >= fighter.nextRocketAt) {
      let target: Fighter | undefined;
      let nearest = rocket.rangeM;
      for (const enemy of this.enemiesOf(fighter.id)) {
        const distance = Math.hypot(enemy.x - fighter.x, enemy.z - fighter.z);
        if (distance > nearest || !this.lineOfSight(fighter.x, fighter.z, enemy.x, enemy.z)) continue;
        nearest = distance;
        target = enemy;
      }
      if (!target) return; // nothing in reach: the rocket waits, loaded
      fighter.nextRocketAt = this.now + rocket.intervalMs;
      const angle = angleTo(fighter.x, fighter.z, target.x, target.z);
      this.projectiles.push({
        id: `s${this.nextProjectile++}`,
        glyphId: '',
        shape: fighter.character.base, // unused: `kind` tells the screen what to draw
        ownerId: fighter.id,
        x: fighter.x,
        z: fighter.z,
        angle,
        speed: rocket.speedMps,
        radius: rocket.radiusM,
        range: rocket.rangeM,
        travelled: 0,
        turnedAtM: 0,
        until: Infinity,
        bouncesLeft: 0,
        dmg: rocket.dmg,
        geometry: { type: 'projectile', rangeM: rocket.rangeM, radiusM: rocket.radiusM, speedMps: rocket.speedMps },
        volley: { angle, shoved: new Set() },
        hooks: { onHit: () => 'keep' }, // flies through everyone on its way
        hit: new Set(),
        returning: false,
        kind: 'rocket',
      });
    }
  }

  /** Traps expire, and a trap with a trigger radius fires on the first enemy of its owner that touches it. */
  private stepTraps(): void {
    for (let i = this.traps.length - 1; i >= 0; i -= 1) {
      const trap = this.traps[i] as Trap;
      let keep = this.now < trap.until;
      if (keep && trap.radius > 0 && trap.onEnter) {
        for (const target of this.enemiesOf(trap.ownerId)) {
          if (this.now < target.shieldUntil) continue; // spawn shield: walks over it safely
          if (Math.hypot(target.x - trap.x, target.z - trap.z) > trap.radius + this.radiusOf(target)) continue;
          if (trap.onEnter(this, trap, target) === 'remove') {
            keep = false;
            break;
          }
        }
      }
      if (!keep) this.traps.splice(i, 1);
    }
  }

  private tickPoison(fighter: Fighter): void {
    if (fighter.poisons.length === 0) return;
    for (const poison of fighter.poisons) {
      // Poison bites once a second so the screen shows readable numbers, not a blur.
      while (fighter.alive && this.now >= poison.nextAt && poison.nextAt <= poison.until) {
        this.damage(fighter, poison.dps, poison.sourceId, false);
        poison.nextAt += 1000;
      }
    }
    fighter.poisons = fighter.poisons.filter((poison) => poison.nextAt <= poison.until);
  }

  /**
   * Returns the damage actually dealt (0 for dead, spawn-shielded or guarded targets).
   * `guardable` false = damage over time, which does not use up Kodee's `?.` shield.
   * `flat` true = an item's own shot (rocket): the source's items neither change it nor feed on it.
   * Items: the source's knife and bat add to `amount`, the target's shield takes from it.
   */
  damage(target: Fighter, amount: number, sourceId: string, guardable = true, flat = false): number {
    if (!target.alive || this.now < target.shieldUntil || amount <= 0) return 0;
    if (guardable && this.now < target.guardUntil) {
      target.guardUntil = 0; // the shield absorbs this one hit
      this.events.fx({ type: 'hit', x: round2(target.x), z: round2(target.z), playerId: target.id, value: 0 });
      return 0;
    }
    const source = this.fighters.get(sourceId);
    const boosted = !flat && source !== undefined && source !== target;
    if (boosted) {
      amount *= source.stats.dmgMult;
      if (guardable) amount += target.maxHp * source.stats.targetMaxHpPct; // a hit, not a poison tick
    }
    amount *= target.stats.takenMult;
    const dealt = Math.min(amount, target.hp);
    target.hp -= dealt;
    if (source && source !== target) source.dmgDealt += dealt;
    // Vampire fangs: quiet (no `fx`), a rapid-fire attack would bury the screen in "+1".
    if (boosted && source.alive) source.hp = Math.min(source.maxHp, source.hp + dealt * source.stats.lifesteal);
    this.events.fx({ type: 'hit', x: round2(target.x), z: round2(target.z), playerId: target.id, value: Math.round(amount) });

    if (target.hp <= 0.001) {
      target.hp = 0;
      target.alive = false;
      if (target.summon) return dealt; // a summoned creature just disappears: no KO, no point, no drop
      target.deaths += 1;
      target.respawnAt = this.now + (this.respawnMs ?? this.data.event.timings.respawnMs);
      target.poisons = [];
      target.fire = idleFire();
      target.burst = null;
      target.queuedShot = null;
      if (source && source !== target) source.kos += 1;
      this.events.fx({ type: 'ko', x: round2(target.x), z: round2(target.z), playerId: target.id, text: source?.name });
      if (target.npc && source && !source.npc) this.onBugSquashed(source, target);
    }
    return dealt;
  }

  // --- EffectContext --------------------------------------------------------

  push(target: Fighter, angle: number, distanceM: number): boolean {
    if (!target.alive) return false;
    let blocked = false;
    for (let moved = 0; moved < distanceM && !blocked; moved += PUSH_STEP_M) {
      const step = Math.min(PUSH_STEP_M, distanceM - moved);
      target.x += Math.cos(angle) * step;
      target.z += Math.sin(angle) * step;
      blocked = this.resolve(target);
    }
    return blocked;
  }

  slow(target: Fighter, pct: number, ms: number): void {
    target.slowPct = clamp(pct, 0, 1);
    target.slowUntil = this.now + ms;
  }

  poison(target: Fighter, dps: number, ms: number, sourceId: string): void {
    if (!target.alive) return;
    target.poisons.push({ dps, until: this.now + ms, nextAt: this.now + 1000, sourceId });
  }

  stun(target: Fighter, ms: number): void {
    if (!target.alive) return;
    target.stunUntil = Math.max(target.stunUntil, this.now + ms);
    this.events.fx({ type: 'stun', x: round2(target.x), z: round2(target.z), playerId: target.id });
  }

  knockUp(target: Fighter, ms: number): void {
    if (!target.alive) return;
    target.stunUntil = Math.max(target.stunUntil, this.now + ms);
    this.events.fx({ type: 'stun', x: round2(target.x), z: round2(target.z), playerId: target.id, value: ms, text: KNOCK_UP_TEXT });
  }

  stealCharge(from: Fighter, to: Fighter): boolean {
    const entry = from.loaded[0];
    const shot = entry?.shots.shift();
    if (!entry || !shot) return false;
    if (entry.shots.length === 0) {
      from.loaded.shift();
      if (from.burst?.entry === entry) from.burst = null;
    }
    // One borrowed charge, even above the thief's own queue limit: that is the reward.
    to.loaded.push({ shape: entry.shape, kind: entry.kind, maxCharges: 1, shots: [shot] });
    return true;
  }

  heal(target: Fighter, amount: number): number {
    if (!target.alive || amount <= 0) return 0;
    const healed = Math.min(amount, target.maxHp - target.hp);
    target.hp += healed;
    this.events.fx({ type: 'heal', x: round2(target.x), z: round2(target.z), playerId: target.id, value: Math.round(healed) });
    return healed;
  }

  blind(target: Fighter, ms: number): void {
    if (!target.alive) return;
    target.blindedUntil = Math.max(target.blindedUntil, this.now + ms);
  }

  root(target: Fighter, ms: number): void {
    if (!target.alive) return;
    target.rootUntil = Math.max(target.rootUntil, this.now + ms);
    this.events.fx({ type: 'stun', x: round2(target.x), z: round2(target.z), playerId: target.id });
  }

  guard(target: Fighter, ms: number): void {
    if (!target.alive) return;
    target.guardUntil = Math.max(target.guardUntil, this.now + ms);
  }

  reflect(target: Fighter, ms: number): void {
    if (!target.alive) return;
    target.reflectUntil = Math.max(target.reflectUntil, this.now + ms);
  }

  /** One projectile of a shot. Speed, hit radius and range come from the attack's geometry, nowhere else. */
  private spawnProjectile(fire: FireInfo, geometry: ProjectileGeometry, angle: number, volley: Volley): Projectile {
    const { owner } = fire;
    const projectile: Projectile = {
      id: `s${this.nextProjectile++}`,
      glyphId: fire.glyphId,
      shape: fire.shape,
      ownerId: owner.id,
      x: owner.x,
      z: owner.z,
      angle,
      speed: geometry.speedMps,
      radius: geometry.radiusM,
      range: geometry.rangeM,
      travelled: 0,
      turnedAtM: 0,
      until: geometry.lifeMs === undefined ? Infinity : this.now + geometry.lifeMs,
      bouncesLeft: geometry.bounces ?? 0,
      dmg: fire.dmg,
      geometry,
      volley,
      hooks: this.hooksOf(fire.shape),
      hit: new Set(),
      returning: false,
    };
    this.projectiles.push(projectile);
    return projectile;
  }

  addTrap(trap: NewTrap): Trap {
    const placed: Trap = { ...trap, id: `t${this.nextTrap++}` };
    this.traps.push(placed);
    // A new wall shoves out whoever stands in it.
    if (placed.wall) for (const fighter of this.fighters.values()) if (fighter.alive) this.resolve(fighter);
    return placed;
  }

  summon(owner: Fighter, s: NewSummon): Fighter {
    const { arena } = this.data.event;
    return this.addFighter({
      id: `sn${this.nextSummon++}`,
      name: owner.name,
      color: owner.color,
      // A fighter with no attacks: only hp and speed matter.
      character: { ...owner.character, hp: s.hp, speed: s.mps / arena.moveSpeedMps, maxLoaded: 0 },
      team: owner.team,
      scale: s.radiusM / arena.playerRadiusM,
      npc: { contactDmg: s.biteDmg, hitMs: s.biteMs },
      summon: { ownerId: owner.id, until: this.now + s.lifeMs, x: s.x, z: s.z, rot: s.rot },
    });
  }

  fx(payload: FxPayload): void {
    this.events.fx(payload);
  }

  // --- views ----------------------------------------------------------------

  private stateOf(fighter: Fighter): PlayerState {
    if (!fighter.alive) return 'dead';
    return this.now < fighter.shieldUntil || this.now < fighter.guardUntil ? 'shielded' : 'alive';
  }

  /** `timeLeft`: ms left in the round, or ms played so far in a round without a time limit. */
  snapshot(timeLeft: number): Snapshot {
    const summons = this.summons();
    return {
      t: this.now,
      timeLeft: Math.max(0, Math.round(timeLeft)),
      players: this.players().map((f) => ({
        id: f.id,
        x: round2(f.x),
        z: round2(f.z),
        rot: round2(f.rot),
        hp: Math.ceil(f.hp),
        maxHp: f.maxHp,
        character: f.character.id,
        color: f.color,
        state: this.stateOf(f),
        ...(f.alive && f.fire.aiming ? { aim: round2(f.fire.aimAngle) } : {}),
        loaded: f.loaded.map((entry) => ({ glyphId: entry.shots[0]?.glyphId ?? '', shape: entry.shape, charges: entry.shots.length })),
        ...(f.team !== null ? { team: f.team } : {}),
        ...(f.scale !== 1 ? { scale: f.scale } : {}),
      })),
      projectiles: [
        ...this.projectiles.map((p) => ({
          id: p.id,
          glyphId: p.glyphId,
          shape: p.shape,
          x: round2(p.x),
          z: round2(p.z),
          rot: round2(p.angle),
          ownerId: p.ownerId,
          ...(p.kind ? { kind: p.kind } : {}),
        })),
        ...this.zones.map((zone) => ({
          id: zone.id,
          glyphId: zone.glyphId,
          shape: zone.shape,
          x: round2(zone.x),
          z: round2(zone.z),
          rot: round2(zone.angle),
          ownerId: zone.ownerId,
        })),
      ],
      pickups: [], // T7
      traps: this.traps.map((t) => ({ id: t.id, type: t.type, x: round2(t.x), z: round2(t.z), ownerId: t.ownerId })),
      ...(summons.length > 0
        ? { summons: summons.map((f) => ({ ...this.enemyView(f), ownerId: f.summon?.ownerId ?? '' })) }
        : {}),
      ...(this.hasNpcs
        ? {
            enemies: this.npcs().map((f) => this.enemyView(f)),
            drops: this.drops.map((d) => ({
              id: d.id,
              type: d.type,
              x: round2(d.x),
              z: round2(d.z),
              ...(d.ownerId !== null ? { ownerId: d.ownerId } : {}),
            })),
          }
        : {}),
    };
  }

  /** Set by a mode that spawns enemies, so its snapshots always carry `enemies` (even when empty). */
  hasNpcs = false;

  private enemyView(f: Fighter): SnapshotEnemy {
    return { id: f.id, x: round2(f.x), z: round2(f.z), rot: round2(f.rot), hp: Math.ceil(f.hp), maxHp: f.maxHp };
  }

  me(fighter: Fighter): MePayload {
    return {
      hp: Math.ceil(fighter.hp),
      maxHp: fighter.maxHp,
      character: fighter.character.id,
      targetShape: this.targetShape(fighter),
      loaded: fighter.loaded.map((entry: LoadedEntry) => ({
        shape: entry.shape,
        kind: entry.kind,
        glyphId: entry.shots[0]?.glyphId ?? '',
        charges: entry.shots.length,
        maxCharges: entry.maxCharges,
      })),
      ...(this.now < fighter.blindedUntil ? { blindedUntil: fighter.blindedUntil } : {}),
      ...(this.now < fighter.boostUntil ? { boostUntil: fighter.boostUntil } : {}),
      ...(fighter.items.size > 0 ? { items: [...fighter.items].map(([id, count]) => ({ id, count })) } : {}),
    };
  }

  /** Most KOs first, then score. `koPoints` / `dmgPoints` come from the mode's params. */
  ranking(koPoints: number, dmgPoints: number): RankingEntry[] {
    return this.players()
      .map((f) => ({
        id: f.id,
        name: f.name,
        character: f.character.id,
        kos: f.kos,
        score: Math.round(f.kos * koPoints + f.dmgDealt * dmgPoints),
        ...(f.team !== null ? { team: f.team } : {}),
      }))
      .sort((a, b) => b.kos - a.kos || b.score - a.score);
  }
}
