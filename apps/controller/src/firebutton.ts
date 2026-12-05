import { FireGesture, type GestureCommand, type GestureConfig } from './fireGesture';

/**
 * Right thumb: FIRE. The whole right zone takes the touch (not just the round button), and the drag is measured
 * from where the thumb landed. The gesture rules live in `FireGesture`; this class only wires pointer events to
 * it, moves the nub and throttles `aim`. There is no aim indicator on the phone: the big screen shows it.
 */
/** `aim` goes out at once when the angle changes (at most one per this gap), and as a keep-alive when still. */
const SEND_EVERY_MS = 25; // 40 Hz: a turning thumb must not wait for the next 20 Hz slot
/** How far the nub may travel, as a share of the button's radius. */
const NUB_TRAVEL = 0.55;
/** How long the "shot sent" flash stays on the button. */
const SHOT_FLASH_MS = 120;

export interface FireCallbacks {
  fireDown(): void;
  aim(angle: number): void;
  /** `angle` present = aimed shot, absent = tap. */
  fireUp(angle?: number): void;
}

export class FireButton {
  private readonly gesture: FireGesture;
  private pointerId: number | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private trailing: ReturnType<typeof setTimeout> | undefined;
  private flash: ReturnType<typeof setTimeout> | undefined;
  private lastSentAt = 0;
  private sentAngle = Number.NaN;
  private silentCancel = false;

  constructor(
    /** Takes the touches: the whole right zone. */
    private readonly zone: HTMLElement,
    private readonly button: HTMLElement,
    private readonly nub: HTMLElement,
    config: GestureConfig,
    private readonly callbacks: FireCallbacks,
    /** True when the front attack is STACK: an aborted press then sends nothing. */
    private readonly cancelIsSilent: () => boolean,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.gesture = new FireGesture(config);
    zone.addEventListener('pointerdown', (event) => this.down(event));
    zone.addEventListener('pointermove', (event) => this.move(event));
    zone.addEventListener('pointerup', (event) => this.up(event));
    // A press the browser took away (system gesture, another app) must never stay stuck.
    zone.addEventListener('pointercancel', (event) => event.pointerId === this.pointerId && this.cancel());
    zone.addEventListener('lostpointercapture', (event) => event.pointerId === this.pointerId && this.cancel());
  }

  /** The screen size changed (rotation): the dead zone follows it. */
  setConfig(config: GestureConfig): void {
    this.gesture.config = config;
  }

  /**
   * Abort a press (screen hidden, view change, pointercancel). The protocol has no cancel message and EVERY
   * `fireUp` fires a shot on the server (a tap fires one unless a hold shot was already used), so:
   * STACK stays silent (the server just keeps waiting; the next fireDown resets it), while BURST must still
   * send `fireUp` or the server would auto-fire until it arrives.
   */
  cancel(): void {
    if (this.pointerId === null) return;
    this.pointerId = null;
    this.run(this.gesture.cancel(this.silentCancel));
    this.end();
  }

  private down(event: PointerEvent): void {
    // The button is never disabled: a press just before `me` reports the new attack must not be lost.
    // With nothing loaded the server simply fires nothing.
    if (this.pointerId !== null) return;
    event.preventDefault();
    this.pointerId = event.pointerId;
    this.silentCancel = this.cancelIsSilent(); // decided now: `me` may be gone by the time the press is aborted
    this.zone.setPointerCapture(event.pointerId);
    this.button.classList.add('pressed');
    this.sentAngle = Number.NaN;
    this.lastSentAt = 0;
    this.run(this.gesture.down(event.clientX, event.clientY, this.now()));
    this.timer = setInterval(() => this.sendAim(true), SEND_EVERY_MS);
  }

  private move(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId) return;
    event.preventDefault();
    this.run(this.gesture.move(event.clientX, event.clientY, this.now()));
    this.draw();
  }

  private up(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId) return;
    this.pointerId = null;
    // The shot leaves in this very event handler: nothing waits for a timer or a frame.
    this.run(this.gesture.up(event.clientX, event.clientY, this.now()));
    this.end();
  }

  private run(commands: GestureCommand[]): void {
    for (const command of commands) {
      if (command.type === 'fireDown') this.callbacks.fireDown();
      else if (command.type === 'aim') this.sendAim(false);
      else {
        this.callbacks.fireUp(command.angle);
        this.button.classList.add('shot');
        clearTimeout(this.flash);
        this.flash = setTimeout(() => this.button.classList.remove('shot'), SHOT_FLASH_MS);
      }
    }
  }

  /** The nub follows the thumb 1:1 until the edge of its travel, with no smoothing delay. */
  private draw(): void {
    const { dx, dy, state } = this.gesture;
    const travel = (this.button.clientWidth / 2) * NUB_TRAVEL;
    const length = Math.hypot(dx, dy);
    const scale = length > travel ? travel / length : 1;
    this.nub.style.transform = `translate(calc(-50% + ${dx * scale}px), calc(-50% + ${dy * scale}px))`;
    this.button.classList.toggle('aiming', state === 'aiming');
  }

  private end(): void {
    clearInterval(this.timer);
    clearTimeout(this.trailing);
    this.trailing = undefined;
    this.button.classList.remove('pressed', 'aiming');
    this.nub.style.transform = 'translate(-50%, -50%)';
  }

  /**
   * 20 `aim` per second while aiming, even with a still thumb: the server ends the aiming state when `aim`
   * stops for `aimTimeoutMs`, so the stream doubles as a keep-alive. A moved thumb sends at once (leading
   * edge, at most one per 50 ms) with one trailing send, so the last angle is never lost.
   */
  private sendAim(keepAlive: boolean): void {
    if (this.gesture.state !== 'aiming') return;
    const { angle } = this.gesture;
    if (!keepAlive && angle === this.sentAngle) return;
    const wait = this.lastSentAt + SEND_EVERY_MS - this.now();
    if (wait > 0) {
      if (keepAlive) return; // a change just went out: it already keeps the aim alive
      this.trailing ??= setTimeout(() => {
        this.trailing = undefined;
        this.sendAim(false);
      }, wait);
      return;
    }
    this.sentAngle = angle;
    this.lastSentAt = this.now();
    this.callbacks.aim(angle);
  }
}
