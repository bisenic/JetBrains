/**
 * Records everything the server sends a screen into a JSON-lines file. The Godot screen plays such a file back
 * with `--replay=<file>` (apps/screen/scripts/net.gd), which is how the trailer is filmed: one recorded round,
 * rendered offline from many camera angles (apps/screen/scripts/trailer.gd).
 *
 *   pnpm exec tsx scripts/record-screen.ts --url ws://127.0.0.1:3000 --out wip/trailer/round.jsonl --seconds 110
 *
 * Each line: { "at": <ms since the first message>, "t": <event>, "d": <payload> }. `--seconds` counts from the
 * first `phase: playing`; everything before it (config, lobby, glyphs) is kept too.
 */
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { connect, type ScreenToServer, type ServerToScreen } from '@sb/shared';

function flag(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at !== -1 && process.argv[at + 1] !== undefined ? (process.argv[at + 1] as string) : fallback;
}

const url = flag('url', 'ws://127.0.0.1:3000');
const out = flag('out', 'wip/trailer/round.jsonl');
const seconds = Number(flag('seconds', '110'));

mkdirSync(dirname(out), { recursive: true });
const file = createWriteStream(out);
const screen = connect<ServerToScreen, ScreenToServer>('screen', { origin: url });
let first = 0;
let lines = 0;
let playing = false;

screen.onAny((t, d) => {
  const now = performance.now();
  if (first === 0) first = now;
  file.write(`${JSON.stringify({ at: Math.round(now - first), t, d })}\n`);
  lines += 1;
});
screen.on('phase', (data) => {
  if (data.phase !== 'playing' || playing) return;
  playing = true;
  console.log(`[record] round started (${data.mode ?? '?'}), recording ${seconds} s into ${out}`);
  setTimeout(() => {
    screen.close();
    file.end(() => {
      console.log(`[record] done: ${lines} messages`);
      process.exit(0);
    });
  }, seconds * 1000);
});
screen.onStatus((status) => console.log(`[record] ${status}`));
