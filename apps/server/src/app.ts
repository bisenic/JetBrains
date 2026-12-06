import { existsSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import type { GameData } from '@sb/shared';
import { Hub, type HubOptions } from './hub';
import { lanAddress } from './lan';
import { registerApk } from './apk';
import { registerCalibrate } from './calibrate';
import { bindGame } from './game/bind';
import { registerPlayground } from './playgroundApi';
import type { Game } from './game/game';
import type { Scorer } from './scorer';

/** Vite dev server ports (see apps/controller and apps/admin vite.config.ts). */
export const DEV_CONTROLLER_PORT = 5173;
export const DEV_ADMIN_PORT = 5174;

export interface AppOptions extends HubOptions {
  /** Validated data/*.json (see `loadData`). */
  data: GameData;
  /** Seeded in tests. */
  rng?: () => number;
  scorer?: Scorer;
  /** 0 = any free port (tests). */
  port: number;
  /** Dev: the Vite dev servers serve the pages and proxy `/ws` here. */
  dev?: boolean;
  /** Address phones use to reach this machine. Default: the LAN IPv4 guess. */
  host?: string;
  /** The fighter playground for testers (see playgroundApi.ts). Default: on in dev, off otherwise. */
  playground?: boolean;
  /** Reported by `/healthz`: the Godot screen started this server and it stops when the screen is gone. */
  exitWithScreen?: boolean;
}

export interface App {
  readonly server: Server;
  readonly hub: Hub;
  readonly game: Game;
  readonly port: number;
  /** What the QR code points to right now: the public link while it works, else the LAN address. */
  readonly joinUrl: string;
  /** The address on the local network (only phones on the same network reach it). */
  readonly lanUrl: string;
  /**
   * The public link came up (`https://...`) or went away (`undefined`), see publicLink.ts.
   * The QR and every connected screen follow at once.
   */
  setPublicUrl(url: string | undefined): void;
  readonly adminUrl: string;
  readonly screenUrl: string;
  close(): Promise<void>;
}

/**
 * Phones keep pages in their cache. Without these headers a phone can show an old build after a rebuild:
 * it reuses the cached index.html, and that still points at the old hashed bundles.
 * Vite's hashed files in /assets/ never change, so they may be cached for good; everything else is checked every time.
 */
function cacheHeaders(res: { setHeader(name: string, value: string): unknown }, path: string): void {
  const hashed = /[\\/]assets[\\/][^\\/]+-[\w-]{8}\.\w+$/.test(path);
  res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
}

/**
 * Did the request come in through the public link (a tunnel or reverse proxy adds these headers)? A request
 * straight from the booth laptop or the LAN has none of them, and nobody can strip them on the way in.
 */
export function cameThroughProxy(headers: IncomingHttpHeaders): boolean {
  return (
    headers['cf-connecting-ip'] !== undefined || headers['x-forwarded-for'] !== undefined || headers.forwarded !== undefined
  );
}

const dist = (app: string): string => fileURLToPath(new URL(`../../${app}/dist`, import.meta.url));

export async function startApp(options: AppOptions): Promise<App> {
  const dev = options.dev ?? false;
  const host = options.host ?? lanAddress();
  const web = express();
  const server = createServer(web);
  // The public link is for players. The operator panel and the big screen stay on the booth's own network:
  // anybody who scanned the QR knows the public address.
  const hub = new Hub({
    ...options,
    allow: (request, role) => role === 'phone' || !cameThroughProxy(request.headers),
  });
  let publicUrl: string | undefined;

  const port = (): number => (server.address() as AddressInfo).port;
  const lanUrl = (): string => `http://${host}:${dev ? DEV_CONTROLLER_PORT : port()}`;
  const joinUrl = (): string => publicUrl ?? lanUrl();
  const adminUrl = (): string => `http://${host}:${dev ? DEV_ADMIN_PORT : port()}/admin/`;

  web.disable('x-powered-by');
  web.get('/healthz', (_req, res) => {
    // `pid` + `exitWithScreen` let a restarted screen adopt (and later stop) a server an earlier screen started.
    res.json({
      ok: true,
      phones: hub.count('phone'),
      screens: hub.count('screen'),
      pid: process.pid,
      exitWithScreen: options.exitWithScreen ?? false,
    });
  });
  // Heartbeat round trip per connection: tells a slow Wi-Fi from a slow game. No names, no tokens.
  web.get('/api/net', (_req, res) => {
    res.set('Cache-Control', 'no-store').json(hub.netStats());
  });
  // Which address the QR carries and why (the operator's first stop when a phone cannot get in).
  web.get('/api/join', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ joinUrl: joinUrl(), lanUrl: lanUrl(), publicUrl: publicUrl ?? null });
  });
  web.get('/qr.png', (_req, res, next) => {
    QRCode.toBuffer(joinUrl(), { width: 512, margin: 2 })
      .then((png) => res.type('png').set('Cache-Control', 'no-store').send(png))
      .catch(next);
  });

  registerApk(web); // /app.apk (T16)
  // Before the static pages. The game is bound further down, when the first request is still far away.
  if (options.playground ?? dev) registerPlayground(web, () => bound.game);

  if (dev) {
    registerCalibrate(web, options.data); // /calibrate page API (T2): writes data/templates, dev only
    web.get('/', (_req, res) => {
      res.type('text').send(`Syntax Brawl server (dev).\nController: ${joinUrl()}\nAdmin: ${adminUrl()}\n`);
    });
  } else {
    const controller = dist('controller');
    const admin = dist('admin');
    if (!existsSync(controller) || !existsSync(admin)) {
      throw new Error('Controller/admin are not built. Run `pnpm build` (or `pnpm start`, which builds first).');
    }
    web.use('/admin', (req, res, next) => {
      if (cameThroughProxy(req.headers)) res.status(403).type('text').send('The operator panel only opens at the booth.');
      else next();
    });
    web.use('/admin', express.static(admin, { setHeaders: cacheHeaders }));
    web.use(express.static(controller, { setHeaders: cacheHeaders }));
  }

  hub.attach(server);
  const bound = bindGame(hub, { data: options.data, joinUrl, rng: options.rng, scorer: options.scorer });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, () => resolve());
  });

  return {
    server,
    hub,
    game: bound.game,
    port: port(),
    get joinUrl() {
      return joinUrl();
    },
    lanUrl: lanUrl(),
    setPublicUrl(url) {
      if (url === publicUrl) return;
      publicUrl = url;
      hub.broadcast('screen', 'config', bound.game.config());
    },
    adminUrl: adminUrl(),
    screenUrl: `ws://${host}:${port()}/ws?role=screen`,
    close: () =>
      new Promise<void>((resolve) => {
        bound.stop();
        hub.close();
        server.close(() => resolve());
      }),
  };
}
