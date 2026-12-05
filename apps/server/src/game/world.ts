import type {
  Attack,
  Character,
  FxPayload,
  GameData,
  Glyph,
  MePayload,
  PlayerState,
  RankingEntry,
  ServerToScreen,
  ShapeId,
  Snapshot,
  SnapshotEnemy,
} from '@sb/shared';
import { buildEffects } from '../effects';
import { angleTo, clamp, lerp, rad, round2, segmentPointDistance, wrapAngle } from './math';
import type { EffectContext, EffectHooks, Fighter, FireState, LoadedEntry, Projectile } from './types';

/** Bugs walk in from the arena edge. */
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
}

/** A shove is applied in steps this long so it cannot jump through an obstacle. */
const PUSH_STEP_M = 0.25;
const SPAWN_RING = 0.65;
const SPAWN_CANDIDATES = 8;

const idleFire = (): FireState => ({
  down: false,
  downAt: 0,
  aiming: false,
  aimAngle: 0,
  aimAt: 0,
  holdUsed: false,
  noHold: false,
});

/**
 * The authoritative round simulation: movement, loaded attacks, firing, projectiles, damage.
 * Pure state + `step(dt)`: no timers, no sockets. The caller owns the clock and the network.
 * All numbers come from `data/*.json`.
 */
export class World implements EffectContext {
  readonly fighters = new Map<string, Fighter>();
  readonly projectiles: Projectile[] = [];
  now: number;

  private readonly data: GameData;
  private readonly rng: () => number;
  private readonly events: WorldEvents;
  private readonly effects: Map<string, EffectHooks>;
  private nextGlyph = 1;
  private nextProjectile = 1;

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

  addFighter({ id, name, color, character, team = null, scale = 1, maxHp = character.hp, npc }: NewFighter): Fighter {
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
      poisons: [],
      fire: idleFire(),
      nextShotAt: 0,
      burst: null,
      kos: 0,
      deaths: 0,
      dmgDealt: 0,
      bestScore: 0,
      team,
      scale,
      npc: npc ? { ...npc, nextHitAt: 0 } : null,
    };
    this.fighters.set(id, fighter);
    this.spawn(fighter);
    return fighter;
  }

  removeFighter(id: string): void {
    this.fighters.delete(id);
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      if (this.projectiles[i]?.ownerId === id) this.projectiles.splice(i, 1);
    }
  }

  fighter(id: string): Fighter | undefined {
    return this.fighters.get(id);
  }

  /** Everyone alive the owner can hurt: all others in a free for all, the other team in team modes. */
  enemiesOf(ownerId: string): Fighter[] {
    const team = this.fighters.get(ownerId)?.team ?? null;
    const out: Fighter[] = [];
    for (const fighter of this.fighters.values()) {
      if (fighter.id === ownerId || !fighter.alive) continue;
      if (team !== null && fighter.team === team) continue; // friendly fire is off
      out.push(fighter);
    }
    return out;
  }

  /** The people in the round (no server-driven enemies). */
  players(): Fighter[] {
    return [...this.fighters.values()].filter((fighter) => !fighter.npc);
  }

  npcs(): Fighter[] {
    return [...this.fighters.values()].filter((fighter) => fighter.npc);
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
    if (attack.kind === 'stack') {
      const entry = fighter.loaded.find((e) => e.shape === shape && e.kind === 'stack' && e.maxCharges === attack.charges);
      if (entry) {
        if (entry.shots.length >= entry.maxCharges) return false; // stack is full
        entry.shots.push({ glyphId, dmg });
      } else {
        if (fighter.loaded.length >= fighter.character.maxLoaded) return false;
        fighter.loaded.push({ shape, kind: 'stack', maxCharges: attack.charges, shots: [{ glyphId, dmg }] });
      }
    } else {
      if (fighter.loaded.length >= fighter.character.maxLoaded) return false;
      const shots = Array.from({ length: attack.charges }, () => ({ glyphId, dmg }));
      fighter.loaded.push({ shape, kind: 'burst', maxCharges: attack.charges, shots });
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
    const { holdUsed } = fighter.fire;
    fighter.fire = idleFire();
    if (!fighter.alive) return;

    if (angle === undefined) {
      if (!holdUsed) this.shoot(fighter, null); // tap: one shot, auto-aim
      return;
    }
    const direction = wrapAngle(angle);
    const front = fighter.loaded[0];
    if (front?.kind === 'burst') {
      fighter.burst = { entry: front, angle: direction }; // the whole clip, emptied in step()
    }
    this.shoot(fighter, direction);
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
      this.tickPoison(fighter);
      if (!fighter.alive) continue;
      if (fighter.npc) this.steerNpc(fighter);
      this.move(fighter, dtS);
      this.autoFire(fighter);
    }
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
        this.damage(target, npc.contactDmg, fighter.id);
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
      fighter.x = Math.cos(angle) * arena.radiusM * NPC_SPAWN_RING;
      fighter.z = Math.sin(angle) * arena.radiusM * NPC_SPAWN_RING;
      fighter.rot = angleTo(fighter.x, fighter.z, 0, 0);
      this.resolve(fighter);
      return;
    }
    // Try a few spots on a ring and take the one farthest from everyone else.
    let best = { x: 0, z: 0, score: -1 };
    const base = this.rng() * Math.PI * 2;
    for (let i = 0; i < SPAWN_CANDIDATES; i += 1) {
      const angle = base + (i / SPAWN_CANDIDATES) * Math.PI * 2;
      const x = Math.cos(angle) * arena.radiusM * SPAWN_RING;
      const z = Math.sin(angle) * arena.radiusM * SPAWN_RING;
      if (arena.obstacles.some((o) => Math.hypot(o.x - x, o.z - z) < o.radiusM + radius)) continue;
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
    fighter.poisons = [];
    fighter.fire = idleFire();
    fighter.burst = null;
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
    const speed = this.data.event.arena.moveSpeedMps * fighter.character.speed * slow;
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
    for (const obstacle of arena.obstacles) {
      const dx = fighter.x - obstacle.x;
      const dz = fighter.z - obstacle.z;
      const distance = Math.hypot(dx, dz);
      const min = obstacle.radiusM + radius;
      if (distance >= min) continue;
      blocked = true;
      if (distance === 0) {
        fighter.x = obstacle.x + min;
      } else {
        fighter.x = obstacle.x + (dx / distance) * min;
        fighter.z = obstacle.z + (dz / distance) * min;
      }
    }
    const limit = arena.radiusM - radius;
    const fromCentre = Math.hypot(fighter.x, fighter.z);
    if (fromCentre > limit) {
      blocked = true;
      fighter.x *= limit / fromCentre;
      fighter.z *= limit / fromCentre;
    }
    return blocked;
  }

  private autoFire(fighter: Fighter): void {
    const { fire } = fighter;
    const { holdMs, aimTimeoutMs } = this.data.event.fire;

    if (fire.aiming && this.now - fire.aimAt > aimTimeoutMs) {
      fire.aiming = false; // the drag stopped: the indicator goes away and release counts as a tap
      fire.noHold = true;
    }
    // Tap-and-hold: BURST auto-fires with auto-aim. STACK keeps waiting for the release.
    if (fire.down && !fire.aiming && !fire.noHold && this.now - fire.downAt >= holdMs) {
      if (fighter.loaded[0]?.kind === 'burst' && this.shoot(fighter, null)) fire.holdUsed = true;
    }
    // An aimed clip keeps emptying in its locked direction.
    if (fighter.burst) {
      if (fighter.loaded[0] !== fighter.burst.entry) fighter.burst = null;
      else this.shoot(fighter, fighter.burst.angle);
    }
  }

  /** Fire one shot from the front of the queue. `angle` null = soft auto-aim. */
  private shoot(fighter: Fighter, angle: number | null): boolean {
    if (!fighter.alive || this.now < fighter.blindedUntil || this.now < fighter.stunUntil) return false;
    if (this.now < fighter.nextShotAt) return false;
    const entry = fighter.loaded[0];
    const shot = entry?.shots.shift();
    if (!entry || !shot) return false;
    if (entry.shots.length === 0) {
      fighter.loaded.shift();
      if (fighter.burst?.entry === entry) fighter.burst = null;
    }

    const attack = this.data.attacks[entry.shape];
    const direction = angle ?? this.autoAim(fighter, attack);
    fighter.rot = direction;
    fighter.nextShotAt = this.now + attack.intervalMs;
    if (attack.speed <= 0) return true; // cones, traps, walls, self effects: T6

    this.projectiles.push({
      id: `s${this.nextProjectile++}`,
      glyphId: shot.glyphId,
      shape: entry.shape,
      ownerId: fighter.id,
      x: fighter.x,
      z: fighter.z,
      angle: direction,
      speed: attack.speed,
      radius: attack.radius,
      range: attack.range,
      travelled: 0,
      dmg: shot.dmg,
      attack,
      hooks: this.effects.get(entry.shape) ?? {},
      hit: new Set(),
      returning: false,
    });
    return true;
  }

  /** Nearest enemy inside the cone around the facing direction, else straight ahead. */
  private autoAim(fighter: Fighter, attack: Attack): number {
    const half = rad(this.data.event.fire.autoAimConeDeg) / 2;
    let best = fighter.rot;
    let nearest = Math.max(attack.range, 1) * 1.25;
    for (const enemy of this.enemiesOf(fighter.id)) {
      const distance = Math.hypot(enemy.x - fighter.x, enemy.z - fighter.z);
      if (distance > nearest) continue;
      const direction = angleTo(fighter.x, fighter.z, enemy.x, enemy.z);
      if (Math.abs(wrapAngle(direction - fighter.rot)) > half) continue;
      nearest = distance;
      best = direction;
    }
    return best;
  }

  private stepProjectiles(dtS: number): void {
    const { arena } = this.data.event;
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.projectiles[i] as Projectile;
      let alive = p.hooks.onTick?.(this, p, dtS) !== 'remove';

      if (alive) {
        const fromX = p.x;
        const fromZ = p.z;
        const distance = p.speed * dtS;
        p.x += Math.cos(p.angle) * distance;
        p.z += Math.sin(p.angle) * distance;
        p.travelled += distance;

        for (const target of this.enemiesOf(p.ownerId)) {
          if (p.hit.has(target.id)) continue;
          const gap = segmentPointDistance(fromX, fromZ, p.x, p.z, target.x, target.z);
          if (gap > p.radius + this.radiusOf(target)) continue;
          p.hit.add(target.id);
          const dealt = this.damage(target, p.dmg, p.ownerId);
          // A spawn-shielded target stops the shot but takes nothing: no bonus effect either.
          const keep = dealt > 0 || !target.alive ? p.hooks.onHit?.(this, p, target) : undefined;
          if (keep !== 'keep') {
            alive = false;
            break;
          }
        }
      }

      if (alive) {
        // A returning boomerang flies home through obstacles so it can never get stuck.
        const blocked =
          !p.returning &&
          (Math.hypot(p.x, p.z) > arena.radiusM ||
            arena.obstacles.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < o.radiusM + p.radius));
        if (blocked || p.travelled >= p.range) alive = p.hooks.onExpire?.(this, p) === 'keep';
      }

      if (!alive) this.projectiles.splice(i, 1);
    }
  }

  private tickPoison(fighter: Fighter): void {
    if (fighter.poisons.length === 0) return;
    for (const poison of fighter.poisons) {
      // Poison bites once a second so the screen shows readable numbers, not a blur.
      while (fighter.alive && this.now >= poison.nextAt && poison.nextAt <= poison.until) {
        this.damage(fighter, poison.dps, poison.sourceId);
        poison.nextAt += 1000;
      }
    }
    fighter.poisons = fighter.poisons.filter((poison) => poison.nextAt <= poison.until);
  }

  /** Returns the damage actually dealt (0 for dead or spawn-shielded targets). */
  damage(target: Fighter, amount: number, sourceId: string): number {
    if (!target.alive || this.now < target.shieldUntil || amount <= 0) return 0;
    const dealt = Math.min(amount, target.hp);
    target.hp -= dealt;
    const source = this.fighters.get(sourceId);
    if (source && source !== target) source.dmgDealt += dealt;
    this.events.fx({ type: 'hit', x: round2(target.x), z: round2(target.z), playerId: target.id, value: Math.round(amount) });

    if (target.hp <= 0.001) {
      target.hp = 0;
      target.alive = false;
      target.deaths += 1;
      target.respawnAt = this.now + this.data.event.timings.respawnMs;
      target.poisons = [];
      target.fire = idleFire();
      target.burst = null;
      if (source && source !== target) source.kos += 1;
      this.events.fx({ type: 'ko', x: round2(target.x), z: round2(target.z), playerId: target.id, text: source?.name });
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

  // --- views ----------------------------------------------------------------

  private stateOf(fighter: Fighter): PlayerState {
    if (!fighter.alive) return 'dead';
    return this.now < fighter.shieldUntil ? 'shielded' : 'alive';
  }

  snapshot(timeLeft: number): Snapshot {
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
        loaded: f.loaded.map((entry) => ({ glyphId: entry.shots[0]?.glyphId ?? '', charges: entry.shots.length })),
        ...(f.team !== null ? { team: f.team } : {}),
        ...(f.scale !== 1 ? { scale: f.scale } : {}),
      })),
      projectiles: this.projectiles.map((p) => ({
        id: p.id,
        glyphId: p.glyphId,
        shape: p.shape,
        x: round2(p.x),
        z: round2(p.z),
        rot: round2(p.angle),
        ownerId: p.ownerId,
      })),
      pickups: [], // T7
      traps: [], // T6
      ...(this.hasNpcs ? { enemies: this.npcs().map((f) => this.enemyView(f)) } : {}),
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
