/**
 * Right thumb: FIRE. Tap = fireDown + fireUp (auto-aim). Drag past the dead zone = aim { angle } while dragging
 * and fireUp { angle } on release. Dragging back into the dead zone cancels aiming. Only a small nub follows
 * the thumb; there is no aim indicator on the phone.
 */
/** `aim` goes out at once when the angle changes (at most one per this gap), and as a keep-alive when still. */
const SEND_EVERY_MS = 50; // 20 Hz
/** How far the nub may travel from the centre of the button, in CSS px (UI size). */
const NUB_TRAVEL_PX = 34;

export interface FireCallbacks {
  fireDown(): void;
  aim(angle: number): void;
  fireUp(angle?: number): void;
}

export class FireButton {
  private pointerId: number | null = null;
  private startX = 0;
  private startY = 0;
  private aiming = false;
  private angle = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastSentAt = 0;
  private sentAngle = Number.NaN;
  private trailing: ReturnType<typeof setTimeout> | undefined;
  /** False = grey (nothing loaded or blinded). A disabled button ignores new touches. */
  enabled = false;
  private silentCancel = false;

  constructor(
    private readonly button: HTMLElement,
    private readonly nub: HTMLElement,
    private readonly deadZonePx: number,
    private readonly callbacks: FireCallbacks,
    /** True when the front attack is STACK: an aborted press then sends nothing. */
    private readonly cancelIsSilent: () => boolean,
  ) {
    button.addEventListener('pointerdown', (event) => this.down(event));
    button.addEventListener('pointermove', (event) => this.move(event));
    button.addEventListener('pointerup', (event) => this.up(event, true));
    button.addEventListener('pointercancel', (event) => {
      if (event.pointerId === this.pointerId) this.cancel();
    });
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
    this.end();
    if (!this.silentCancel) this.callbacks.fireUp();
  }

  private down(event: PointerEvent): void {
    if (!this.enabled || this.pointerId !== null) return;
    event.preventDefault();
    this.pointerId = event.pointerId;
    this.silentCancel = this.cancelIsSilent(); // decided now: `me` may be gone by the time the press is aborted
    this.button.setPointerCapture(event.pointerId);
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.aiming = false;
    this.button.classList.add('pressed');
    this.sentAngle = Number.NaN;
    this.lastSentAt = 0;
    this.callbacks.fireDown();
    this.timer = setInterval(() => this.flush(), SEND_EVERY_MS);
  }

  private move(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - this.startX;
    const dy = event.clientY - this.startY;
    const length = Math.hypot(dx, dy);
    const scale = length > NUB_TRAVEL_PX ? NUB_TRAVEL_PX / length : 1;
    this.nub.style.transform = `translate(calc(-50% + ${dx * scale}px), calc(-50% + ${dy * scale}px))`;
    this.aiming = length > this.deadZonePx;
    // Drag vector (dx, dy), dy positive = down = +z on the big screen: angle = atan2(dy, dx).
    if (this.aiming) {
      this.angle = Math.atan2(dy, dx);
      this.sendAim(false);
    }
  }

  private up(event: PointerEvent, fire: boolean): void {
    if (event.pointerId !== this.pointerId) return;
    this.pointerId = null;
    const aimed = fire && this.aiming;
    const angle = this.angle;
    this.end();
    if (aimed) this.callbacks.fireUp(angle);
    else this.callbacks.fireUp();
  }

  private end(): void {
    clearInterval(this.timer);
    clearTimeout(this.trailing);
    this.trailing = undefined;
    this.aiming = false;
    this.button.classList.remove('pressed');
    this.nub.style.transform = 'translate(-50%, -50%)';
  }

  /**
   * 20 `aim` per second while aiming, even with a still thumb: the server ends the aiming state when `aim`
   * stops for `aimTimeoutMs`, so the stream doubles as a keep-alive. A moved thumb sends at once (leading
   * edge, at most one per 50 ms) with one trailing send, so the last angle is never lost.
   */
  private flush(): void {
    this.sendAim(true);
  }

  private sendAim(keepAlive: boolean): void {
    if (!this.aiming) return;
    if (!keepAlive && this.angle === this.sentAngle) return;
    const wait = this.lastSentAt + SEND_EVERY_MS - performance.now();
    if (wait > 0) {
      if (keepAlive) return; // a change just went out: it already keeps the aim alive
      this.trailing ??= setTimeout(() => {
        this.trailing = undefined;
        this.sendAim(false);
      }, wait);
      return;
    }
    this.sentAngle = this.angle;
    this.lastSentAt = performance.now();
    this.callbacks.aim(this.angle);
  }
}
