/** Left thumb: a floating joystick. The stick appears where the thumb lands inside the zone. */

/** Stick radius in CSS px (UI size, not a game number). */
const RADIUS_PX = 56;
const DEAD = 0.12;
const SEND_EVERY_MS = 50; // 20 Hz

export class Joystick {
  private pointerId: number | null = null;
  private originX = 0;
  private originY = 0;
  private x = 0;
  private y = 0;
  private lastX = 0;
  private lastY = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly zone: HTMLElement,
    private readonly base: HTMLElement,
    private readonly knob: HTMLElement,
    private readonly send: (x: number, y: number) => void,
  ) {
    zone.addEventListener('pointerdown', (event) => this.down(event));
    zone.addEventListener('pointermove', (event) => this.move(event));
    zone.addEventListener('pointerup', (event) => this.up(event));
    zone.addEventListener('pointercancel', (event) => this.up(event));
    this.rest();
  }

  /** Stop and send a zero (screen hidden, phase change). */
  release(): void {
    if (this.pointerId === null && this.lastX === 0 && this.lastY === 0) return;
    this.pointerId = null;
    this.finish();
  }

  /** Put the idle stick back at its resting spot (call after the zone becomes visible or resizes). */
  rest(): void {
    if (this.pointerId !== null) return;
    const rect = this.zone.getBoundingClientRect();
    this.place(rect.width * 0.5, rect.height * 0.62);
    this.knob.style.transform = 'translate(-50%, -50%)';
    this.base.classList.remove('active');
  }

  private place(x: number, y: number): void {
    this.base.style.left = `${x}px`;
    this.base.style.top = `${y}px`;
  }

  private down(event: PointerEvent): void {
    if (this.pointerId !== null) return;
    event.preventDefault();
    this.pointerId = event.pointerId;
    this.zone.setPointerCapture(event.pointerId);
    const rect = this.zone.getBoundingClientRect();
    this.originX = event.clientX;
    this.originY = event.clientY;
    this.place(event.clientX - rect.left, event.clientY - rect.top);
    this.base.classList.add('active');
    this.x = 0;
    this.y = 0;
    this.timer = setInterval(() => this.flush(), SEND_EVERY_MS);
  }

  private move(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId) return;
    event.preventDefault();
    let dx = event.clientX - this.originX;
    let dy = event.clientY - this.originY;
    const length = Math.hypot(dx, dy);
    if (length > RADIUS_PX) {
      dx = (dx / length) * RADIUS_PX;
      dy = (dy / length) * RADIUS_PX;
    }
    this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    const magnitude = Math.hypot(dx, dy) / RADIUS_PX;
    if (magnitude < DEAD) {
      this.x = 0;
      this.y = 0;
    } else {
      // y is positive DOWN on purpose: PROTOCOL.md "Axes and the fixed screen mapping".
      this.x = dx / RADIUS_PX;
      this.y = dy / RADIUS_PX;
    }
  }

  private up(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId) return;
    this.pointerId = null;
    this.finish();
  }

  private finish(): void {
    clearInterval(this.timer);
    this.x = 0;
    this.y = 0;
    this.lastX = 0;
    this.lastY = 0;
    this.send(0, 0);
    this.rest();
  }

  private flush(): void {
    const x = Math.round(this.x * 100) / 100;
    const y = Math.round(this.y * 100) / 100;
    if (x === this.lastX && y === this.lastY) return;
    this.lastX = x;
    this.lastY = y;
    this.send(x, y);
  }
}
