/**
 * `--exit-with-screen`: the Godot screen started this server, so the server must not outlive it. Normally the
 * screen kills the server when it quits. If the screen crashes or is killed from Task Manager, nobody does: so
 * the server stops on its own when no screen has been connected for `goneMs`.
 * A plain `pnpm dev` / `pnpm start` server never creates one of these.
 */
export interface ScreenWatchOptions {
  /** Connected screens right now. */
  screens: () => number;
  /** No screen for this long = stop. */
  goneMs: number;
  /** Called once. */
  onGone: () => void;
  now?: () => number;
}

export class ScreenWatch {
  private lastSeen: number;
  private done = false;
  private readonly now: () => number;

  constructor(private readonly options: ScreenWatchOptions) {
    this.now = options.now ?? Date.now;
    this.lastSeen = this.now(); // the screen gets `goneMs` to connect after the server starts
  }

  /** Call regularly (a few times per second is plenty). */
  check(): void {
    if (this.done) return;
    const now = this.now();
    if (this.options.screens() > 0) {
      this.lastSeen = now;
      return;
    }
    if (now - this.lastSeen >= this.options.goneMs) {
      this.done = true;
      this.options.onGone();
    }
  }
}
