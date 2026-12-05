// What an attack's `geometry` (data/attacks.json) means in the arena plane. The server simulation, the bots
// and the tests use these helpers; the Godot screen mirrors `aimShapeOf` in `config.gd` (`aim_shape`), and
// `pnpm test` compares the two when Godot is installed. No zod and no Node APIs: safe for the phone bundle.
import type { Attack, AttackGeometry, ChannelGeometry, ProjectileGeometry } from './data/schema';

const rad = (deg: number): number => (deg * Math.PI) / 180;

/**
 * What the aim indicator draws for an attack, in metres from the shooter's centre along the aim direction.
 * The real shot covers exactly this: a band `lengthM` long and `widthM` wide with a round cap of `widthM / 2`
 * at the far end (the projectile's body at max range), plus, for fans and cones, two edges at `coneHalfRad`
 * to each side that are also `lengthM` long.
 */
export interface AimShape {
  lengthM: number;
  /** Full hit width of one shot's body (0 for an instant cone, which has no body). */
  widthM: number;
  /** Half of the fan or cone angle in radians, 0 = a single straight shot. */
  coneHalfRad: number;
}

/** Null = the attack does not travel (heal, reflect, trap, wall, tornado): no indicator. */
export function aimShapeOf(attack: Pick<Attack, 'geometry'>): AimShape | null {
  const g = attack.geometry;
  switch (g.type) {
    case 'projectile':
      return { lengthM: g.rangeM, widthM: g.radiusM * 2, coneHalfRad: pelletsOf(g) > 1 ? rad(g.spreadDeg ?? 0) / 2 : 0 };
    case 'cone':
      return { lengthM: g.rangeM, widthM: 0, coneHalfRad: rad(g.coneDeg) / 2 };
    case 'beam':
      // The laser's hit area is a band with round ends, exactly like a projectile's path.
      return { lengthM: g.rangeM, widthM: g.widthM, coneHalfRad: 0 };
    default:
      return null; // spin is all around the shooter: no direction to show
  }
}

/** How long a laser or tornado stays on the field (ms). The shooter cannot fire again before it ends. */
export function channelMs(geometry: ChannelGeometry): number {
  return geometry.ticks * geometry.tickMs;
}

export function pelletsOf(geometry: ProjectileGeometry): number {
  return geometry.pellets ?? 1;
}

/** The direction of every projectile one shot releases: one, or a fan spread evenly over `spreadDeg`. */
export function fanAngles(geometry: ProjectileGeometry, angle: number): number[] {
  const pellets = pelletsOf(geometry);
  if (pellets <= 1) return [angle];
  const spread = rad(geometry.spreadDeg ?? 0);
  return Array.from({ length: pellets }, (_, i) => angle + spread * (i / (pellets - 1) - 0.5));
}

/**
 * How far from the shooter's centre this attack can touch a target's centre, for a target of `targetRadiusM`.
 * Auto-aim and the bots use it to decide whether an enemy is worth shooting at. 0 = it has no reach.
 */
export function reachOf(geometry: AttackGeometry, targetRadiusM: number): number {
  switch (geometry.type) {
    case 'projectile':
    case 'spot':
      return geometry.rangeM + geometry.radiusM + targetRadiusM;
    case 'cone':
      return geometry.rangeM + targetRadiusM;
    case 'beam':
      return geometry.rangeM + geometry.widthM / 2 + targetRadiusM;
    case 'spin':
      return geometry.radiusM + targetRadiusM;
    case 'wall':
      return geometry.rangeM + geometry.thicknessM / 2 + targetRadiusM;
    case 'self':
      return 0;
  }
}
