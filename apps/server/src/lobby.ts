import { randomUUID } from 'node:crypto';
import type { LobbyPlayer, ServerToPhone, ServerToScreen } from '@sb/shared';
import type { Client, Hub } from './hub';

/**
 * T0 placeholder so every app can talk end to end: `join` -> `welcome`, and the screen gets
 * `config` + `lobby`. T3 replaces this file with the real game server (phases, resume grace
 * period, character offers). Message shapes already follow docs/PROTOCOL.md.
 */

export interface LobbyConfig {
  eventName: string;
  arena: string;
  joinUrl: () => string;
}

interface Player {
  id: string;
  token: string;
  name: string;
  color: string;
}

// Placeholder palette: T3 hands out unique colours from data.
const COLORS = ['#ff318c', '#fc801d', '#7f52ff', '#21d789', '#07c3f2', '#fcf84a', '#ff5b5b', '#b74af7'];
const MAX_NAME_LENGTH = 16;

function readJoin(data: unknown): { name: string; token?: string } {
  const { name, token } = (typeof data === 'object' && data !== null ? data : {}) as {
    name?: unknown;
    token?: unknown;
  };
  const clean = typeof name === 'string' ? name.trim().slice(0, MAX_NAME_LENGTH) : '';
  return { name: clean || 'Player', token: typeof token === 'string' ? token : undefined };
}

export function registerLobby(hub: Hub, config: LobbyConfig): void {
  const byToken = new Map<string, Player>();
  const online = new Map<Client, Player>();

  const toScreen = <K extends keyof ServerToScreen>(event: K, data: ServerToScreen[K], to?: Client): void =>
    to ? hub.send(to, event, data) : hub.broadcast('screen', event, data);
  const toPhone = <K extends keyof ServerToPhone>(to: Client, event: K, data: ServerToPhone[K]): void =>
    hub.send(to, event, data);

  const lobby = (): ServerToScreen['lobby'] => ({
    players: [...new Set(online.values())].map(({ id, name, color }): LobbyPlayer => ({ id, name, color })),
  });

  hub.onConnect((client) => {
    if (client.role !== 'screen') return;
    toScreen('config', { eventName: config.eventName, joinUrl: config.joinUrl(), arena: config.arena }, client);
    toScreen('lobby', lobby(), client);
  });

  hub.on('phone', 'join', (client, data) => {
    const { name, token } = readJoin(data);
    let player = token ? byToken.get(token) : undefined;
    if (player) {
      player.name = name;
    } else {
      const n = byToken.size;
      player = { id: `p${n + 1}`, token: randomUUID(), name, color: COLORS[n % COLORS.length] ?? '#ffffff' };
      byToken.set(player.token, player);
    }
    online.set(client, player);
    toPhone(client, 'welcome', { id: player.id, token: player.token, color: player.color, serverTime: Date.now() });
    toScreen('lobby', lobby());
  });

  hub.onDisconnect((client) => {
    if (online.delete(client)) toScreen('lobby', lobby());
  });
}
