export interface Point {
  x: number;
  z: number;
}

export interface Positioned extends Point {
  id: string;
  state: string;
}

/** Nearest living player that is not `selfId`, or undefined. */
export function nearestEnemy<T extends Positioned>(self: Point & { id: string }, players: readonly T[]): T | undefined {
  let best: T | undefined;
  let bestDistance = Infinity;
  for (const p of players) {
    if (p.id === self.id || p.state === 'dead') continue;
    const d = Math.hypot(p.x - self.x, p.z - self.z);
    if (d < bestDistance) {
      bestDistance = d;
      best = p;
    }
  }
  return best;
}

/** Radians, atan2(z, x): 0 = right, PI/2 = down the screen (the protocol's aim angle). */
export function angleTo(from: Point, to: Point): number {
  return Math.atan2(to.z - from.z, to.x - from.x);
}

/**
 * Joystick vector: wander (a slowly turning heading) plus a pull towards the enemy when it is farther than
 * `keepAway` metres. Result is clamped to the unit circle.
 */
export function moveVector(
  self: Point,
  enemy: Point | undefined,
  wanderAngle: number,
  keepAway = 4,
): { x: number; y: number } {
  let x = Math.cos(wanderAngle) * 0.5;
  let y = Math.sin(wanderAngle) * 0.5;
  if (enemy) {
    const dx = enemy.x - self.x;
    const dz = enemy.z - self.z;
    const distance = Math.hypot(dx, dz) || 1;
    const pull = distance > keepAway ? 1 : -0.3;
    x += (dx / distance) * pull;
    y += (dz / distance) * pull;
  }
  const length = Math.hypot(x, y);
  if (length > 1) {
    x /= length;
    y /= length;
  }
  return { x, y };
}
