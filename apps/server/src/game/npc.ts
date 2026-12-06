import { angleTo } from './math';
import type { Fighter, Npc, SpitSpec } from './types';

/**
 * How server-driven enemies fight (Bug Swarm, GAME_DESIGN §10). Called once per tick for every living bug,
 * before the world moves it: this only sets where the bug wants to go (`moveX`/`moveZ`), what it is doing
 * (`npc.act`) and where it looks (`npc.face`).
 *
 * - a plain bug and a **tick** walk straight at the nearest enemy and bite when they touch it;
 * - a **mosquito** flies (the world lets it over rock, water and walls), stays `spit.rangeM`..`spit.keepM` away,
 *   circles its target and spits at it;
 * - a **titan** walks up, winds up and charges in a straight line; sometimes a second charge follows.
 *
 * No pathfinding: obstacles just slide a walking bug.
 */

/** What the bugs need from the world. `World` is the only implementation. */
export interface NpcWorld {
  readonly now: number;
  enemiesOf(ownerId: string): Fighter[];
  /** Server-driven enemies on the field. */
  npcs(): Fighter[];
  radiusOf(fighter: Fighter): number;
  lineOfSight(ax: number, az: number, bx: number, bz: number): boolean;
  onObstacle(x: number, z: number, radius: number): boolean;
  damage(target: Fighter, amount: number, sourceId: string): number;
  /** Shove a fighter; true = something solid stopped it. */
  push(target: Fighter, angle: number, distanceM: number): boolean;
  spit(owner: Fighter, angle: number, spec: SpitSpec, dmg: number): void;
  random(): number;
}

/** The screen shows a bite or a spit this long. */
const ATTACK_SHOW_MS = 300;
/** Bugs keep this share of their two radii between each other, so a wave is a crowd and not one stack. */
const SPACING = 0.9;
/** How hard a bug steers away from its neighbours, against 1 for its own goal. */
const SPACING_PULL = 0.8;
/** A mosquito circles its target at this share of its speed. */
const STRAFE_SPEED = 0.45;
/** A titan throws whoever it hits this far off its line, radians (so they land beside its path, not ahead). */
const KNOCK_SIDE = Math.PI / 4;

export function steerNpc(world: NpcWorld, fighter: Fighter, dtS: number): void {
  const npc = fighter.npc;
  if (!npc) return;
  npc.face = null;
  const target = nearestEnemy(world, fighter);
  if (npc.kind === 'mosquito' && npc.spit) steerMosquito(world, fighter, npc, npc.spit, target);
  else if (npc.kind === 'titan' && npc.charge) steerTitan(world, fighter, npc, target, dtS);
  else steerBiter(world, fighter, npc, target);
}

interface Target {
  fighter: Fighter;
  distance: number;
}

function nearestEnemy(world: NpcWorld, fighter: Fighter): Target | undefined {
  let best: Target | undefined;
  for (const enemy of world.enemiesOf(fighter.id)) {
    const distance = Math.hypot(enemy.x - fighter.x, enemy.z - fighter.z);
    if (!best || distance < best.distance) best = { fighter: enemy, distance };
  }
  return best;
}

const stop = (fighter: Fighter): void => {
  fighter.moveX = fighter.moveZ = 0;
};

/** Head for (dx, dz) at `speed` (0..1 of its own), steering a little away from the other bugs. */
function head(world: NpcWorld, fighter: Fighter, dx: number, dz: number, speed = 1): void {
  const length = Math.hypot(dx, dz);
  let x = length > 0 ? dx / length : 0;
  let z = length > 0 ? dz / length : 0;
  if (fighter.npc?.kind) {
    // Only the bugs of a swarm keep apart; a practice dummy has no `kind`.
    for (const other of world.npcs()) {
      if (other === fighter || !other.alive || other.npc?.flying !== fighter.npc.flying) continue;
      const ox = fighter.x - other.x;
      const oz = fighter.z - other.z;
      const gap = Math.hypot(ox, oz);
      const room = (world.radiusOf(fighter) + world.radiusOf(other)) * SPACING;
      if (gap >= room || gap === 0) continue;
      const pull = (SPACING_PULL * (room - gap)) / room;
      x += (ox / gap) * pull;
      z += (oz / gap) * pull;
    }
  }
  const total = Math.hypot(x, z);
  if (total > 1) {
    x /= total;
    z /= total;
  }
  fighter.moveX = x * speed;
  fighter.moveZ = z * speed;
}

/** Walks straight at the nearest enemy and bites when it touches. */
function steerBiter(world: NpcWorld, fighter: Fighter, npc: Npc, target: Target | undefined): void {
  if (npc.act?.type === 'attack' && world.now >= npc.act.until) npc.act = null;
  if (!target) return stop(fighter);
  const reach = world.radiusOf(fighter) + world.radiusOf(target.fighter);
  if (target.distance <= reach * 1.1) {
    stop(fighter);
    fighter.rot = angleTo(fighter.x, fighter.z, target.fighter.x, target.fighter.z);
    if (world.now >= npc.nextHitAt && world.now >= fighter.stunUntil) {
      npc.nextHitAt = world.now + npc.hitMs;
      if (npc.contactDmg > 0) npc.act = { type: 'attack', until: world.now + ATTACK_SHOW_MS };
      world.damage(target.fighter, npc.contactDmg, fighter.id);
    }
    return;
  }
  head(world, fighter, target.fighter.x - fighter.x, target.fighter.z - fighter.z);
}

/** Flies to spitting range, circles the target, backs off when it comes too close, and spits when it can see it. */
function steerMosquito(world: NpcWorld, fighter: Fighter, npc: Npc, spec: SpitSpec, target: Target | undefined): void {
  if (npc.act?.type === 'attack' && world.now >= npc.act.until) npc.act = null;
  if (!target) {
    npc.act = null;
    return stop(fighter);
  }
  const { x: tx, z: tz } = target.fighter;
  const aim = angleTo(fighter.x, fighter.z, tx, tz);
  npc.face = aim;
  const stunned = world.now < fighter.stunUntil || world.now < fighter.rootUntil;

  if (npc.act?.type === 'windup') {
    stop(fighter);
    if (stunned) {
      npc.act = null; // knocked out of it: it has to wind up again
    } else if (world.now >= npc.act.until) {
      world.spit(fighter, aim, spec, npc.contactDmg);
      npc.nextHitAt = world.now + npc.hitMs;
      npc.act = { type: 'attack', until: world.now + ATTACK_SHOW_MS };
    }
    return;
  }

  // Over rock its spit would be swallowed at once, and behind rock it cannot see: it flies on until it is clear.
  const clear = !world.onObstacle(fighter.x, fighter.z, spec.radiusM) && world.lineOfSight(fighter.x, fighter.z, tx, tz);
  const dx = tx - fighter.x;
  const dz = tz - fighter.z;
  if (target.distance > spec.rangeM || !clear) {
    head(world, fighter, dx, dz);
    return;
  }
  if (!stunned && world.now >= npc.nextHitAt && npc.act === null) {
    npc.act = { type: 'windup', until: world.now + spec.windupMs, again: false };
    stop(fighter);
    return;
  }
  if (target.distance < spec.keepM) head(world, fighter, -dx, -dz);
  else head(world, fighter, -dz * npc.strafe, dx * npc.strafe, STRAFE_SPEED); // sideways: a slow circle
}

/** Walks up, winds up, dashes in a straight line through everyone in its way, rests. Sometimes dashes twice. */
function steerTitan(world: NpcWorld, fighter: Fighter, npc: Npc, target: Target | undefined, dtS: number): void {
  const spec = npc.charge;
  if (!spec) return;
  const act = npc.act;
  const held = world.now < fighter.stunUntil || world.now < fighter.rootUntil;
  const rest = (): void => {
    npc.act = { type: 'rest', until: world.now + spec.restMs };
  };

  if (act?.type === 'windup') {
    stop(fighter);
    if (held) return rest(); // a stun or a root breaks the charge
    if (target) fighter.rot = angleTo(fighter.x, fighter.z, target.fighter.x, target.fighter.z);
    // The direction is locked the moment it sets off: a step aside during the dash is a dodge.
    if (world.now >= act.until) npc.act = { type: 'charge', angle: fighter.rot, leftM: spec.distanceM, hit: new Set(), again: act.again };
    return;
  }

  if (act?.type === 'charge') {
    stop(fighter);
    if (held) return rest();
    const step = Math.min(spec.speedMps * dtS, act.leftM);
    const blocked = world.push(fighter, act.angle, step);
    fighter.rot = act.angle;
    act.leftM -= step;
    for (const enemy of world.enemiesOf(fighter.id)) {
      if (act.hit.has(enemy.id)) continue;
      const gap = Math.hypot(enemy.x - fighter.x, enemy.z - fighter.z);
      if (gap > world.radiusOf(fighter) + world.radiusOf(enemy)) continue;
      act.hit.add(enemy.id);
      world.damage(enemy, npc.contactDmg, fighter.id);
      // Thrown aside, to the side of the line it stood on.
      const off = Math.sin(angleTo(fighter.x, fighter.z, enemy.x, enemy.z) - act.angle) >= 0 ? KNOCK_SIDE : -KNOCK_SIDE;
      world.push(enemy, act.angle + off, spec.knockM);
    }
    if (blocked || act.leftM <= 0) {
      if (!act.again && target && world.random() < spec.againChance) {
        npc.act = { type: 'windup', until: world.now + spec.againWindupMs, again: true };
      } else {
        rest();
      }
    }
    return;
  }

  if (act?.type === 'rest') {
    stop(fighter);
    if (world.now >= act.until) npc.act = null;
    return;
  }

  if (!target) return stop(fighter);
  const { x: tx, z: tz } = target.fighter;
  const gap = target.distance - world.radiusOf(fighter) - world.radiusOf(target.fighter);
  if (!held && gap <= spec.triggerM && world.lineOfSight(fighter.x, fighter.z, tx, tz)) {
    npc.act = { type: 'windup', until: world.now + spec.windupMs, again: false };
    return stop(fighter);
  }
  head(world, fighter, tx - fighter.x, tz - fighter.z);
}
