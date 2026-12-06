import { DEV_MODE } from './devMode';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { format } from 'node:util';
import QRCode from 'qrcode';
import { startApp, type App } from './app';
import { loadTemplates } from '@sb/shared/node';
import { parseServerArgs } from './args';
import { dataDir, loadData } from './data';
import { lanCandidates } from './lan';
import { recognizerScorer } from './scorer';
import { ScreenWatch } from './screenWatch';
import { processAlive } from './parentWatch';
import { PublicLink } from './publicLink';

/** `--exit-with-screen`: stop when no screen has been connected for this long. */
const SCREEN_GONE_MS = 10_000;
const SCREEN_CHECK_MS = 500;
const PARENT_CHECK_MS = 1000;

const args = parseServerArgs(process.argv.slice(2));

if (args.logFile) {
  // Started by the Godot screen there is no console: keep a log the operator can open.
  const file = args.logFile;
  mkdirSync(dirname(file), { recursive: true });
  for (const level of ['log', 'warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...parts: unknown[]) => {
      original(...parts);
      try {
        appendFileSync(file, `${new Date().toISOString()} ${format(...parts)}\n`);
      } catch {
        // a full disk must not stop the game
      }
    };
  }
}

let app: App | undefined;
let link: PublicLink | undefined;
let stopping = false;

/** The one way out: close sockets and the port, then exit. T9 (persistence) saves state here too. */
async function shutdown(reason: string, code = 0): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`Stopping: ${reason}`);
  const force = setTimeout(() => process.exit(code), 2000); // never hang on a stuck socket
  force.unref();
  link?.stop(); // the tunnel is a child process: never leave it behind
  await app?.close();
  process.exit(code);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  // Bad data must stop the server here, not break a round later.
  const data = loadData();
  const templates = loadTemplates(dataDir());
  // A shape without templates always fizzles: refuse to start rather than hand a player a dead attack.
  const missing = data.event.enabledCharacters
    .flatMap((id) => [data.characters[id].base, data.characters[id].boost])
    .filter((shape) => (templates[shape]?.length ?? 0) === 0);
  if (missing.length > 0) {
    throw new Error(`No templates in data/templates for: ${missing.join(', ')}. Record them at /calibrate (pnpm dev).`);
  }
  const playground = args.playground || DEV_MODE;
  app = await startApp({
    port: args.port,
    dev: args.dev,
    playground,
    data,
    scorer: recognizerScorer(templates),
    exitWithScreen: args.exitWithScreen,
  });
  const started = app;
  const qr = await QRCode.toString(started.joinUrl, { type: 'terminal', small: true });
  const others = lanCandidates().filter((address) => !started.lanUrl.includes(`//${address}:`));
  console.log(
    [
      '',
      `  Syntax Brawl server${args.dev ? ' (dev)' : ''}${args.exitWithScreen ? ' (started by the screen)' : ''}`,
      '',
      `  Phones  ${started.joinUrl}${args.tunnel ? '   (same network only; the public link is starting)' : ''}`,
      `  Admin   ${started.adminUrl}`,
      `  Screen  ${started.screenUrl}`,
      ...(playground ? ['', '  Developer mode is ON: every phone has the "D" dev sandbox button. Not for the booth (src/devMode.ts).'] : []),
      ...(others.length > 0 ? ['', `  Wrong address? Other adapters: ${others.join(', ')}  (set SB_HOST=<ip>)`] : []),
      '',
      qr,
    ].join('\n'),
  );

  if (args.tunnel) {
    link = new PublicLink({
      port: started.port,
      fixedUrl: args.publicUrl,
      onChange: (url) => {
        started.setPublicUrl(url); // the QR on the big screen follows
        if (!url) return; // PublicLink logged why
        QRCode.toString(url, { type: 'terminal', small: true }).then(
          (code) => console.log(`\n  [public link] UP: phones on ANY network (other Wi-Fi, mobile data) join at\n  ${url}\n\n${code}`),
          () => console.log(`[public link] UP: ${url}`),
        );
      },
    });
    link.start();
  }

  if (args.exitWithScreen) {
    const hub = app.hub;
    const watch = new ScreenWatch({
      screens: () => hub.count('screen'),
      goneMs: SCREEN_GONE_MS,
      onGone: () => void shutdown(`no screen connected for ${SCREEN_GONE_MS / 1000} s`),
    });
    setInterval(() => watch.check(), SCREEN_CHECK_MS);
  }
  const { parentPid } = args;
  if (parentPid !== undefined) {
    // The Godot screen that started this server is gone (closed, stopped in the editor, crashed): stop now.
    setInterval(() => {
      if (!processAlive(parentPid)) void shutdown(`the screen process ${parentPid} is gone`);
    }, PARENT_CHECK_MS);
  }
} catch (error) {
  // Fail loudly: a half-started booth server is worse than none.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
