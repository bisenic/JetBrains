/**
 * Network contract. Mirrors docs/PROTOCOL.md, which is the source of truth.
 *
 * T0 holds only the transport (envelope, roles, heartbeat) and the few events the
 * end-to-end skeleton needs. T1 completes the event maps. Do not change shapes here
 * without the lead's approval.
 */

export const ROLES = ['phone', 'screen', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Endpoint: `ws://<host>:<port>/ws?role=phone|screen|admin` */
export const WS_PATH = '/ws';

export const PING = 'ping';
export const PONG = 'pong';

/** The server sends `ping` this often; the client answers `pong`. */
export const HEARTBEAT_INTERVAL_MS = 5000;
/** A peer that stays silent this long is dropped. */
export const HEARTBEAT_TIMEOUT_MS = 15000;
/** Client reconnect delays: 1 s, 2 s, 4 s, then 5 s forever. */
export const RECONNECT_BACKOFF_MS: readonly number[] = [1000, 2000, 4000, 5000];

/** Wire format, both directions: `{ "t": "<event>", "d": { ...payload } }`. */
export interface Envelope {
  t: string;
  d?: unknown;
}

export function encode(t: string, d?: unknown): string {
  return JSON.stringify(d === undefined ? { t } : { t, d });
}

/** Returns null for anything that is not a valid envelope. Never throws. */
export function decode(raw: string): Envelope | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { t, d } = parsed as { t?: unknown; d?: unknown };
  if (typeof t !== 'string' || t.length === 0) return null;
  return { t, d };
}

// ---------------------------------------------------------------------------
// Event maps (T0 subset, T1 completes them per docs/PROTOCOL.md)
// ---------------------------------------------------------------------------

export type PlayerId = string;

export interface LobbyPlayer {
  id: PlayerId;
  name: string;
  color: string;
  character?: string;
}

export interface PhoneToServer {
  join: { name: string; token?: string };
}

export interface ServerToPhone {
  welcome: { id: PlayerId; token: string; color: string; serverTime: number };
}

export interface ServerToScreen {
  config: { eventName: string; joinUrl: string; arena: string };
  lobby: { players: LobbyPlayer[]; votes?: Record<string, number> };
}

/** The screen and the admin page send nothing over WebSocket yet. */
export type ScreenToServer = Record<never, never>;
export type AdminToServer = Record<never, never>;
export type ServerToAdmin = Record<never, never>;
