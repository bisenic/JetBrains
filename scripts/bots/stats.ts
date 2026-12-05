/** Client-side load numbers. The server exposes no tick-time metric, so jitter is measured from arrival times. */
export interface LoadReport {
  botsConnected: number;
  botsTotal: number;
  snapshots: number;
  snapshotsPerSecond: number;
  avgBytes: number;
  maxBytes: number;
  avgIntervalMs: number;
  maxIntervalMs: number;
  draws: number;
  avgScore: number;
  fizzleShare: number;
  /** Gaps over PAUSE_MS between snapshots: the server pauses snapshots between rounds, so they are not jitter. */
  pauses: number;
}

export const PAUSE_MS = 500;

export class LoadStats {
  private snapshots = 0;
  private bytesSum = 0;
  private bytesMax = 0;
  private intervals = 0;
  private intervalSum = 0;
  private intervalMax = 0;
  private pauses = 0;
  private lastAt: number | undefined;
  private draws = 0;
  private scoreSum = 0;
  private fizzles = 0;
  private windowStart: number;

  constructor(now: number) {
    this.windowStart = now;
  }

  snapshot(at: number, bytes: number): void {
    this.snapshots += 1;
    this.bytesSum += bytes;
    this.bytesMax = Math.max(this.bytesMax, bytes);
    if (this.lastAt !== undefined) {
      const gap = at - this.lastAt;
      if (gap > PAUSE_MS) this.pauses += 1;
      else {
        this.intervals += 1;
        this.intervalSum += gap;
        this.intervalMax = Math.max(this.intervalMax, gap);
      }
    }
    this.lastAt = at;
  }

  /** Forget the previous arrival (after a screen reconnect) so the gap is not counted as jitter. */
  resetInterval(): void {
    this.lastAt = undefined;
  }

  drawResult(score: number, fizzle: boolean): void {
    this.draws += 1;
    this.scoreSum += score;
    if (fizzle) this.fizzles += 1;
  }

  /** Builds a report for the time since the last `take()` (or the start) and starts a new window. */
  take(now: number, botsConnected: number, botsTotal: number): LoadReport {
    const seconds = Math.max(0.001, (now - this.windowStart) / 1000);
    const report: LoadReport = {
      botsConnected,
      botsTotal,
      snapshots: this.snapshots,
      snapshotsPerSecond: this.snapshots / seconds,
      avgBytes: this.snapshots ? this.bytesSum / this.snapshots : 0,
      maxBytes: this.bytesMax,
      avgIntervalMs: this.intervals ? this.intervalSum / this.intervals : 0,
      maxIntervalMs: this.intervalMax,
      draws: this.draws,
      avgScore: this.draws ? this.scoreSum / this.draws : 0,
      fizzleShare: this.draws ? this.fizzles / this.draws : 0,
      pauses: this.pauses,
    };
    this.snapshots = this.bytesSum = this.bytesMax = 0;
    this.intervals = this.intervalSum = this.intervalMax = 0;
    this.draws = this.scoreSum = this.fizzles = this.pauses = 0;
    this.windowStart = now;
    return report;
  }
}

export function formatReport(label: string, r: LoadReport): string {
  return (
    `[${label}] bots ${r.botsConnected}/${r.botsTotal} | snapshots ${r.snapshotsPerSecond.toFixed(1)}/s | ` +
    `size avg ${Math.round(r.avgBytes)} B max ${r.maxBytes} B | ` +
    `interval avg ${r.avgIntervalMs.toFixed(1)} ms max ${r.maxIntervalMs.toFixed(0)} ms (tick 50 ms), ${r.pauses} pauses | ` +
    `draws ${r.draws} avg score ${r.avgScore.toFixed(2)} fizzle ${(r.fizzleShare * 100).toFixed(0)}%`
  );
}
