/**
 * The FIRE gesture as a small explicit state machine. Pure: no DOM, no timers, no network. `FireButton` feeds it
 * pointer events and does what the returned commands say, so every rule here is unit-tested.
 *
 *   idle ──down──▶ pressed ──drag past deadZonePx──▶ aiming
 *                     ▲                                 │
 *                     └──── back inside exitPx ─────────┘
 *   pressed ──up──▶ idle   = tap: `fireUp` without an angle (the server auto-aims)
 *   aiming  ──up──▶ idle   = aimed shot: `fireUp { angle }`
 *   any     ──cancel──▶ idle
 *
 * What makes it feel right on a real thumb:
 * - A quick tap that slides a little is still a tap (shorter than `tapMs` and never past `flickPx`).
 * - A fast flick counts even when the browser delivered almost no move events: the lift position is a sample too.
 * - A thumb rolls when it lifts. The shot uses the direction at the fullest extension in the last `settleMs`,
 *   so the roll does not bend it.
 * - Leaving the aim takes a clear move back (`exitPx` < `deadZonePx`), so the state does not flicker at the edge.
 */
export interface GestureConfig {
  /** Drag farther than this from where the thumb landed = aiming. */
  deadZonePx: number;
  /** While aiming, coming back closer than this returns to tap mode. */
  exitPx: number;
  /** A press shorter than this that never went past `flickPx` is a tap, however it slid. */
  tapMs: number;
  flickPx: number;
  /** On release, look this far back for the fullest extension of the drag. */
  settleMs: number;
}

export type GestureState = 'idle' | 'pressed' | 'aiming';

export type GestureCommand =
  | { type: 'fireDown' }
  /** The aim direction changed (radians, atan2(dy, dx): 0 = right, PI/2 = down the screen). */
  | { type: 'aim'; angle: number }
  /** `angle` present = aimed shot, absent = tap (auto-aim). */
  | { type: 'fireUp'; angle?: number };

interface Sample {
  t: number;
  dx: number;
  dy: number;
  length: number;
}

/** Dead zone and friends from the screen size: a thumb on a tablet travels farther than on a small phone. */
export function gestureConfig(
  fire: { aimDeadZonePx: number; aimDeadZonePct: number; tapMs: number },
  shortSidePx: number,
): GestureConfig {
  const deadZonePx = Math.max(fire.aimDeadZonePx, fire.aimDeadZonePct * shortSidePx);
  return { deadZonePx, exitPx: deadZonePx * 0.6, tapMs: fire.tapMs, flickPx: deadZonePx * 1.8, settleMs: 70 };
}

export class FireGesture {
  state: GestureState = 'idle';
  /** Thumb offset from where it landed, CSS px (for the nub). */
  dx = 0;
  dy = 0;
  /** Current aim direction, valid while `state === 'aiming'`. */
  angle = 0;

  private originX = 0;
  private originY = 0;
  private downAt = 0;
  private farthest = 0;
  private samples: Sample[] = [];

  constructor(public config: GestureConfig) {}

  down(x: number, y: number, t: number): GestureCommand[] {
    if (this.state !== 'idle') return [];
    this.state = 'pressed';
    this.originX = x;
    this.originY = y;
    this.downAt = t;
    this.dx = this.dy = 0;
    this.farthest = 0;
    this.samples = [];
    return [{ type: 'fireDown' }];
  }

  move(x: number, y: number, t: number): GestureCommand[] {
    if (this.state === 'idle') return [];
    const sample = this.sample(x, y, t);
    let entered = false;
    if (this.state === 'pressed') {
      if (sample.length <= this.config.deadZonePx) return [];
      this.state = 'aiming';
      entered = true;
    } else if (sample.length < this.config.exitPx) {
      this.state = 'pressed'; // back at the centre: release is a tap again
      return [];
    }
    // Drag vector (dx, dy), dy positive = down = +z on the big screen: angle = atan2(dy, dx).
    const angle = Math.atan2(sample.dy, sample.dx);
    if (!entered && angle === this.angle) return [];
    this.angle = angle;
    return [{ type: 'aim', angle }];
  }

  up(x: number, y: number, t: number): GestureCommand[] {
    if (this.state === 'idle') return [];
    this.move(x, y, t); // the lift position counts: a fast flick may have no other sample past the dead zone
    const aiming = this.state === 'aiming';
    const quickTap = t - this.downAt < this.config.tapMs && this.farthest <= this.config.flickPx;
    this.reset();
    if (!aiming || quickTap) return [{ type: 'fireUp' }];
    return [{ type: 'fireUp', angle: this.releaseAngle(t) }];
  }

  /** Abort the press (view change, screen hidden, lost pointer). `silent` = send nothing. */
  cancel(silent: boolean): GestureCommand[] {
    if (this.state === 'idle') return [];
    this.reset();
    return silent ? [] : [{ type: 'fireUp' }];
  }

  private sample(x: number, y: number, t: number): Sample {
    const dx = x - this.originX;
    const dy = y - this.originY;
    const sample = { t, dx, dy, length: Math.hypot(dx, dy) };
    this.dx = dx;
    this.dy = dy;
    this.farthest = Math.max(this.farthest, sample.length);
    this.samples.push(sample);
    // Keep only what `releaseAngle` can still need.
    while (this.samples.length > 1 && t - (this.samples[0] as Sample).t > this.config.settleMs) this.samples.shift();
    return sample;
  }

  /** Direction at the fullest extension within `settleMs` before the release (ignores the lift-off roll). */
  private releaseAngle(t: number): number {
    let best: Sample | undefined;
    for (const sample of this.samples) {
      if (t - sample.t > this.config.settleMs) continue;
      if (!best || sample.length > best.length) best = sample;
    }
    return best ? Math.atan2(best.dy, best.dx) : this.angle;
  }

  private reset(): void {
    this.state = 'idle';
    this.dx = this.dy = 0;
  }
}
