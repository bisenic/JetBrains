/**
 * Headless phone bots + client-side load report (card T12).
 *
 *   pnpm bots                                   6 bots on ws://127.0.0.1:3000 until Ctrl+C
 *   pnpm bots -- --count 30 --seconds 60        load test, prints a report every 5 s and at the end
 *   pnpm bots -- --count 4                      watchable match for the attract-mode demo
 *   pnpm bots -- --url ws://192.168.1.20:3000
 *
 * Options: --count N  --url ws://host:port  --seconds S (0 = forever)  --seed N  --fire-ms MS  --draw-ms MS  --start 0|1
 *
 * Bots read positions from one extra role=screen connection (like a player watching the TV). The server
 * has no tick-time metric, so the load report is measured on the client: snapshots per second, JSON size and
 * the gap between snapshot arrivals (how late the 50 ms tick is, plus network and event-loop noise).
 */
import { readFileSync } from 'node:fs';
import {
  CHARACTER_IDS,
  connect,
  encode,
  reachOf,
  type Attack,
  type CharacterId,
  type Glyph,
  type MePayload,
  type ModeId,
  type PhoneToServer,
  type Phase,
  type ServerToPhone,
  type ServerToScreen,
  type ScreenToServer,
  type ShapeId,
  type Snapshot,
  SHAPE_IDS,
  TICK_RATE_HZ,
} from '@sb/shared';
import { angleTo, moveVector, nearestEnemy } from './bots/aim';
import { parseArgs, type BotOptions } from './bots/args';
import { noisyGlyph } from './bots/glyph';
import { createRng, pick, type Rng } from './bots/rng';
import { LoadStats, formatReport } from './bots/stats';

const INPUT_MS = Math.ceil(1000 / TICK_RATE_HZ) + 5; // a little under the 20/s limit
const REPORT_MS = 5000;
const PRACTICE_MS = 4000;

let options: BotOptions;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error('usage: pnpm bots -- [--count N] [--url ws://host:port] [--seconds S] [--seed N] [--fire-ms MS] [--draw-ms MS] [--start 0|1]');
  process.exit(2);
}

const stamp = (): string => new Date().toISOString().slice(11, 23);
const log = (message: string): void => console.log(`${stamp()} ${message}`);

// The server re-scores every drawing, so the bots "draw" a recorded template of their target shape.
const templateCache = new Map<ShapeId, Glyph[]>();
function samplesOf(shape: ShapeId): Glyph[] {
  let samples = templateCache.get(shape);
  if (!samples) {
    try {
      const file = JSON.parse(readFileSync(new URL(`../data/templates/${shape}.json`, import.meta.url), 'utf8')) as {
        samples?: Glyph[];
      };
      samples = file.samples ?? [];
    } catch {
      samples = [];
    }
    templateCache.set(shape, samples);
  }
  return samples;
}

// Melee attacks (Gopher's slash, Air's tornado) only land up close, so a bot holding one walks in that far.
const attacks = new Map<ShapeId, Attack>(
  (JSON.parse(readFileSync(new URL('../data/attacks.json', import.meta.url), 'utf8')) as Attack[]).map((a) => [a.shape, a]),
);
const BODY_M = 0.5;
/** How far to stay from the nearest enemy, and how close it must be before firing (Infinity = any range). */
function rangeFor(shape: ShapeId | undefined): { keepAway: number; fireWithin: number } {
  const attack = shape ? attacks.get(shape) : undefined;
  const reach = attack ? reachOf(attack.geometry, BODY_M) : 0;
  // A summon (Py's snake) walks to the enemy by itself: no need to get close.
  if (!attack || reach === 0 || reach > 6 || attack.effect.id === 'summon') return { keepAway: 4, fireWithin: Infinity };
  return { keepAway: Math.max(1.2, reach * 0.55), fireWithin: reach };
}

const stats = new LoadStats(Date.now());
/** Plain event counters for the final line (queue messages, practice answers...). */
const counters = new Map<string, number>();
const count = (name: string): void => void counters.set(name, (counters.get(name) ?? 0) + 1);
let snapshot: Snapshot | undefined;

// ---------------------------------------------------------------------------
// The screen connection: positions for the bots, numbers for the report.
// ---------------------------------------------------------------------------
const screen = connect<ServerToScreen, ScreenToServer>('screen', { origin: options.url });
screen.on('snapshot', (data) => {
  snapshot = data;
  stats.snapshot(performance.now(), Buffer.byteLength(encode('snapshot', data)));
});
// A round never starts on its own: somebody has to press start. With `--start 0` that is the operator (Esc on the
// big screen); otherwise this connection asks while the lobby waits (ignored until enough bots have joined).
let lobbyWaiting = false;
screen.on('phase', (data) => {
  lobbyWaiting = data.phase === 'attract';
});
if (options.start) setInterval(() => lobbyWaiting && screen.send('start', {}), 1000).unref();
let screenStatus = '';
screen.onStatus((status) => {
  if (status !== screenStatus) log(`[screen] ${status}`);
  screenStatus = status;
  if (status !== 'connected') {
    snapshot = undefined;
    stats.resetInterval();
  }
});

// ---------------------------------------------------------------------------
// One bot = one phone.
// ---------------------------------------------------------------------------
class Bot {
  connected = false;
  private readonly client = connect<ServerToPhone, PhoneToServer>('phone', { origin: options.url });
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private id: string | undefined;
  private token: string | undefined;
  private phase: Phase | undefined;
  private me: MePayload | undefined;
  private queued = false;
  private wander: number;
  private lastDraw = 0;
  private lastFire = 0;
  private lastPractice = 0;
  private firing = false;

  constructor(
    readonly name: string,
    private readonly rng: Rng,
  ) {
    this.wander = rng() * Math.PI * 2;
    const c = this.client;
    c.onStatus((status) => {
      const was = this.connected;
      this.connected = status === 'connected';
      if (this.connected) c.send('join', this.token ? { name, token: this.token } : { name });
      else if (was && status !== 'closed') log(`[${name}] ${status}`);
    });
    c.on('welcome', (d) => {
      this.id = d.id;
      this.token = d.token;
    });
    c.on('phase', (d) => {
      this.phase = d.phase;
      this.queued = false;
      if (d.phase !== 'playing') this.firing = false;
    });
    c.on('queue', () => {
      count('queue msgs');
      this.queued = true;
    });
    c.on('me', (d) => {
      this.me = d;
    });
    c.on('voteStart', (d) => {
      const mode = pick(this.rng, d.modes);
      if (mode) this.later(200 + this.rng() * 1500, () => c.send('vote', { mode: mode satisfies ModeId }));
    });
    c.on('offer', (d) => {
      this.queued = false;
      const id = pick(this.rng, d.characters);
      if (id) this.later(300 + this.rng() * 1200, () => c.send('pickCharacter', { id: id satisfies CharacterId }));
    });
    // The lobby: take a free fighter, then say ready. After a round: always up for a rematch.
    c.on('lobbyState', (d) => {
      if (this.phase !== 'attract') return;
      if (!d.character) {
        const id = pick(this.rng, CHARACTER_IDS.filter((other) => !d.taken.includes(other)));
        if (id) this.later(200 + this.rng() * 800, () => c.send('pickCharacter', { id }));
      } else if (!d.ready) this.later(200 + this.rng() * 800, () => c.send('ready', { ready: true }));
    });
    c.on('rematch', (d) => {
      if (!d.again) this.later(500 + this.rng() * 1500, () => c.send('playAgain', {}));
    });
    c.on('practiceResult', () => count('practiceResult'));
    c.on('drawResult', (d) => stats.drawResult(d.score, d.fizzle));
    const tick = setInterval(() => this.tick(), INPUT_MS);
    this.timers.add(tick as unknown as ReturnType<typeof setTimeout>);
  }

  private later(ms: number, fn: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, ms);
    this.timers.add(timer);
  }

  private self(): Snapshot['players'][number] | undefined {
    return snapshot?.players.find((p) => p.id === this.id);
  }

  private tick(): void {
    if (!this.connected) return;
    const now = Date.now();
    if (this.queued && now - this.lastPractice > PRACTICE_MS * (0.5 + this.rng())) {
      this.lastPractice = now;
      this.practice();
      return;
    }
    const me = this.self();
    if (this.phase !== 'playing' || !me || me.state === 'dead') return;
    const enemy = nearestEnemy(me, snapshot?.players ?? []);
    this.wander += (this.rng() - 0.5) * 0.4;
    const range = rangeFor(this.me?.loaded[0]?.shape ?? this.me?.targetShape);
    const v = moveVector(me, enemy, this.wander, range.keepAway);
    this.client.send('input', { x: Number(v.x.toFixed(3)), y: Number(v.y.toFixed(3)) });

    const loaded = this.me?.loaded.length ?? 0;
    if (loaded === 0 && now - this.lastDraw > options.drawMs * (0.7 + this.rng() * 0.6)) {
      this.lastDraw = now;
      this.draw();
    }
    const inReach = !enemy || Math.hypot(enemy.x - me.x, enemy.z - me.z) <= range.fireWithin;
    if (loaded > 0 && inReach && !this.firing && now - this.lastFire > options.fireMs * (0.7 + this.rng() * 0.6)) {
      this.lastFire = now;
      this.fire(enemy ? angleTo(me, enemy) : undefined);
    }
  }

  private draw(): void {
    const shape = this.me?.targetShape;
    if (!shape) return;
    const glyph = pick(this.rng, samplesOf(shape));
    if (glyph) this.client.send('draw', { glyph: noisyGlyph(glyph, this.rng), localScore: 0.8 });
  }

  private practice(): void {
    const shape = pick(this.rng, SHAPE_IDS);
    const glyph = shape && pick(this.rng, samplesOf(shape));
    count('practiceDraw sent');
    if (glyph) this.client.send('practiceDraw', { glyph: noisyGlyph(glyph, this.rng) });
  }

  /** Mostly a tap (auto-aim); sometimes drag, a few `aim`s, then an aimed release. */
  private fire(angle: number | undefined): void {
    const c = this.client;
    c.send('fireDown', {});
    if (angle === undefined || this.rng() > 0.25) {
      this.later(60 + this.rng() * 80, () => c.send('fireUp', {}));
      return;
    }
    this.firing = true;
    const steps = 3 + Math.floor(this.rng() * 3);
    for (let i = 1; i <= steps; i += 1) {
      this.later(i * INPUT_MS, () => c.send('aim', { angle: angle + (this.rng() - 0.5) * 0.2 }));
    }
    this.later((steps + 1) * INPUT_MS, () => {
      c.send('fireUp', { angle });
      this.firing = false;
    });
  }

  close(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    this.timers.clear();
    this.client.close();
  }
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------
const rng = createRng(options.seed);
const bots: Bot[] = [];
for (let i = 0; i < options.count; i += 1) {
  // Stagger the joins a little, like people walking up to the booth.
  setTimeout(() => bots.push(new Bot(`Bot ${i + 1}`, createRng(Math.floor(rng() * 2 ** 31)))), i * 40);
}
log(`${options.count} bots -> ${options.url}${options.seconds ? ` for ${options.seconds} s` : ' (Ctrl+C to stop)'}, seed ${options.seed}`);

const connectedCount = (): number => bots.filter((b) => b.connected).length;
const report = (label: string): void => {
  console.log(`${stamp()} ${formatReport(label, stats.take(Date.now(), connectedCount(), options.count))}`);
};
const reporter = setInterval(() => report('load'), REPORT_MS);

let stopping = false;
function stop(): void {
  if (stopping) return;
  stopping = true;
  clearInterval(reporter);
  report('final window');
  log(`events: ${JSON.stringify(Object.fromEntries(counters))}`);
  log('(server tick time is not exposed: all numbers are measured on the client)');
  for (const bot of bots) bot.close();
  screen.close();
  setTimeout(() => process.exit(0), 200);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('uncaughtException', (error) => log(`[error] ${error.message}`));
process.on('unhandledRejection', (error) => log(`[error] ${String(error)}`));
if (options.seconds > 0) setTimeout(stop, options.seconds * 1000);
