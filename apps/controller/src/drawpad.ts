import { pathLength, type Point, type Stroke } from '@sb/shared';

export interface DrawPadOptions {
  maxStrokes: number;
  autoSubmitMs: number;
  /** Used instead of `autoSubmitMs` while the drawing has fewer strokes than `expectedStrokes()`. */
  nextStrokeWaitMs: number;
  /** Strokes of the shape the player is drawing now (λ = 2): lifting the finger mid-shape must not submit half of it. */
  expectedStrokes(): number;
  /** Called with the finished drawing, in canvas CSS pixels (y down). */
  onSubmit(strokes: Stroke[]): void;
}

/** A stroke shorter than this is an accidental tap, not drawing. UI constant, not a game number. */
const MIN_STROKE_PX = 8;
/**
 * Brush width as a share of the pad's shorter side. The hint symbol is bold monospace at 0.55 of the pad
 * (style.css `.hint`), whose stems measure ~0.04 of the pad (screenshot of the built page); 0.045 is the same weight, a touch bolder.
 */
const BRUSH_RATIO = 0.045;

/** The centre drawing square: pointer events, up to `maxStrokes`, auto-submit after the last stroke. */
export class DrawPad {
  private readonly ctx: CanvasRenderingContext2D;
  private strokes: Stroke[] = [];
  private current: Stroke | null = null;
  private pointerId: number | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private width = 1;
  private height = 1;
  enabled = true;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly options: DrawPadOptions,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('pointerdown', (event) => this.down(event));
    canvas.addEventListener('pointermove', (event) => this.move(event));
    canvas.addEventListener('pointerup', (event) => this.up(event));
    canvas.addEventListener('pointercancel', (event) => this.up(event));
    this.resize();
  }

  /** Drop whatever is on the canvas without submitting it. */
  reset(): void {
    clearTimeout(this.timer);
    this.strokes = [];
    this.current = null;
    this.pointerId = null;
    this.redraw();
  }

  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    this.width = Math.max(1, this.canvas.clientWidth);
    this.height = Math.max(1, this.canvas.clientHeight);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.redraw();
  }

  private point(event: PointerEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private down(event: PointerEvent): void {
    if (!this.enabled || this.pointerId !== null || this.strokes.length >= this.options.maxStrokes) return;
    event.preventDefault();
    clearTimeout(this.timer);
    this.pointerId = event.pointerId;
    this.canvas.setPointerCapture(event.pointerId);
    this.current = [this.point(event)];
    this.redraw();
  }

  private move(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId || !this.current) return;
    event.preventDefault();
    const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    for (const sample of events.length > 0 ? events : [event]) this.current.push(this.point(sample));
    this.redraw();
  }

  private up(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId || !this.current) return;
    this.pointerId = null;
    const stroke = this.current;
    this.current = null;
    if (pathLength(stroke) >= MIN_STROKE_PX) this.strokes.push(stroke);
    this.redraw();
    if (this.strokes.length === 0) return;
    if (this.strokes.length >= this.options.maxStrokes) this.submit();
    else {
      const unfinished = this.strokes.length < this.options.expectedStrokes();
      const wait = unfinished ? this.options.nextStrokeWaitMs : this.options.autoSubmitMs;
      this.timer = setTimeout(() => this.submit(), wait);
    }
  }

  private submit(): void {
    clearTimeout(this.timer);
    const strokes = this.strokes;
    this.strokes = [];
    this.redraw();
    if (strokes.length > 0) this.options.onSubmit(strokes);
  }

  private redraw(): void {
    const { ctx } = this;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.lineWidth = Math.max(4, Math.min(this.width, this.height) * BRUSH_RATIO);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#ff7bb5';
    const all = this.current ? [...this.strokes, this.current] : this.strokes;
    for (const stroke of all) {
      const first = stroke[0];
      if (!first) continue;
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      if (stroke.length === 1) ctx.lineTo(first.x + 0.1, first.y);
      for (const p of stroke) ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
  }
}
