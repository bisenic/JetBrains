import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import type { GameData } from '@sb/shared';
import { Hub, type HubOptions } from './hub';
import { lanAddress } from './lan';
import { registerLobby } from './lobby';

/** Vite dev server ports (see apps/controller and apps/admin vite.config.ts). */
export const DEV_CONTROLLER_PORT = 5173;
export const DEV_ADMIN_PORT = 5174;

export interface AppOptions extends HubOptions {
  /** Validated data/*.json (see `loadData`). */
  data: GameData;
  /** 0 = any free port (tests). */
  port: number;
  /** Dev: the Vite dev servers serve the pages and proxy `/ws` here. */
  dev?: boolean;
  /** Address phones use to reach this machine. Default: the LAN IPv4 guess. */
  host?: string;
}

export interface App {
  readonly server: Server;
  readonly hub: Hub;
  readonly port: number;
  /** What the QR code points to. */
  readonly joinUrl: string;
  readonly adminUrl: string;
  readonly screenUrl: string;
  close(): Promise<void>;
}

const dist = (app: string): string => fileURLToPath(new URL(`../../${app}/dist`, import.meta.url));

export async function startApp(options: AppOptions): Promise<App> {
  const dev = options.dev ?? false;
  const host = options.host ?? lanAddress();
  const web = express();
  const server = createServer(web);
  const hub = new Hub(options);

  const port = (): number => (server.address() as AddressInfo).port;
  const joinUrl = (): string => `http://${host}:${dev ? DEV_CONTROLLER_PORT : port()}`;
  const adminUrl = (): string => `http://${host}:${dev ? DEV_ADMIN_PORT : port()}/admin/`;

  web.disable('x-powered-by');
  web.get('/healthz', (_req, res) => {
    res.json({ ok: true, phones: hub.count('phone'), screens: hub.count('screen') });
  });
  web.get('/qr.png', (_req, res, next) => {
    QRCode.toBuffer(joinUrl(), { width: 512, margin: 2 })
      .then((png) => res.type('png').set('Cache-Control', 'no-store').send(png))
      .catch(next);
  });

  if (dev) {
    web.get('/', (_req, res) => {
      res.type('text').send(`Syntax Brawl server (dev).\nController: ${joinUrl()}\nAdmin: ${adminUrl()}\n`);
    });
  } else {
    const controller = dist('controller');
    const admin = dist('admin');
    if (!existsSync(controller) || !existsSync(admin)) {
      throw new Error('Controller/admin are not built. Run `pnpm build` (or `pnpm start`, which builds first).');
    }
    web.use('/admin', express.static(admin));
    web.use(express.static(controller));
  }

  hub.attach(server);
  const { event } = options.data;
  registerLobby(hub, { eventName: event.eventName, arena: event.arena.name, joinUrl });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, () => resolve());
  });

  return {
    server,
    hub,
    port: port(),
    joinUrl: joinUrl(),
    adminUrl: adminUrl(),
    screenUrl: `ws://${host}:${port()}/ws?role=screen`,
    close: () =>
      new Promise<void>((resolve) => {
        hub.close();
        server.close(() => resolve());
      }),
  };
}
