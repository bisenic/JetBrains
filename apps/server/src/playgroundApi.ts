import express, { type Express } from 'express';
import type { Game } from './game/game';
import { parsePlaygroundAction } from './game/playground';

export const PLAYGROUND_ROUTE = '/api/playground';

/**
 * The playground's HTTP API, for the tester's panel on the phone (apps/controller/src/playground.ts).
 * Registered only on a server started with `--dev`, `--playground` or `SB_PLAYGROUND=1`: on a booth server the
 * route does not exist, so the phones never show the panel.
 *
 * - `GET  /api/playground?token=<phone token>` -> `PlaygroundState`
 * - `POST /api/playground` with `{ token, ...PlaygroundAction }` -> `PlaygroundState` (400 bad action, 403 unknown token)
 *
 * It is HTTP and not a WebSocket event on purpose: the phone <-> server contract (docs/PROTOCOL.md) stays as it is.
 */
export function registerPlayground(web: Express, game: () => Game): void {
  // The Android app's page does not come from this server, so the browser asks first (CORS).
  web.use(PLAYGROUND_ROUTE, (req, res, next) => {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Methods': 'GET, POST',
      'Cache-Control': 'no-store',
    });
    if (req.method === 'OPTIONS') res.sendStatus(204);
    else next();
  });

  web.get(PLAYGROUND_ROUTE, (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    res.json(game().playgroundState(game().memberByToken(token)));
  });

  web.post(PLAYGROUND_ROUTE, express.json({ limit: '2kb' }), (req, res) => {
    const body: unknown = req.body;
    const token = typeof body === 'object' && body !== null ? (body as { token?: unknown }).token : undefined;
    const member = typeof token === 'string' ? game().memberByToken(token) : undefined;
    if (!member) {
      res.status(403).json({ error: 'unknown token: join the game first' });
      return;
    }
    const action = parsePlaygroundAction(body);
    if (!action || !game().playground(member.id, action, Date.now())) {
      res.status(400).json({ error: 'bad playground action' });
      return;
    }
    res.json(game().playgroundState(member));
  });
}
