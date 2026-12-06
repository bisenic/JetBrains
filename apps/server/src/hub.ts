import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
  PING,
  PONG,
  WS_PATH,
  decode,
  encode,
  isRole,
  type Role,
} from '@sb/shared';

export interface Client {
  readonly id: number;
  readonly role: Role;
  readonly ws: WebSocket;
  lastSeen: number;
  /** When the last heartbeat ping left, 0 = answered. */
  pingAt: number;
  /** Round trip of the last answered heartbeat in ms (network + the client's event loop), -1 = none yet. */
  rttMs: number;
}

export interface HubOptions {
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  /** May this request open a socket with this role? Default: everybody may. Refused = HTTP 403. */
  allow?: (request: IncomingMessage, role: Role) => boolean;
}

type MessageHandler = (client: Client, data: unknown) => void;
type ClientHandler = (client: Client) => void;

/**
 * WebSocket transport: accepts `/ws?role=...`, speaks the `{t, d}` envelope, runs the
 * heartbeat and routes messages by role + event. It knows nothing about the game.
 * Payloads arrive as `unknown`: handlers must validate them.
 */
export class Hub {
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly clients = new Set<Client>();
  private readonly handlers = new Map<string, MessageHandler>();
  private readonly connectHandlers: ClientHandler[] = [];
  private readonly disconnectHandlers: ClientHandler[] = [];
  private readonly intervalMs: number;
  private readonly timeoutMs: number;
  private readonly allow: (request: IncomingMessage, role: Role) => boolean;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private nextId = 1;

  constructor(options: HubOptions = {}) {
    this.intervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
    this.timeoutMs = options.heartbeatTimeoutMs ?? HEARTBEAT_TIMEOUT_MS;
    this.allow = options.allow ?? (() => true);
  }

  attach(server: Server): void {
    server.on('upgrade', (request, socket, head) => this.upgrade(request, socket, head));
    this.heartbeat = setInterval(() => this.beat(), this.intervalMs);
  }

  /** One handler per role + event. */
  on(role: Role, event: string, handler: MessageHandler): void {
    this.handlers.set(`${role}:${event}`, handler);
  }

  onConnect(handler: ClientHandler): void {
    this.connectHandlers.push(handler);
  }

  onDisconnect(handler: ClientHandler): void {
    this.disconnectHandlers.push(handler);
  }

  send(client: Client, event: string, data?: unknown): void {
    if (client.ws.readyState === client.ws.OPEN) client.ws.send(encode(event, data));
  }

  broadcast(role: Role, event: string, data?: unknown): void {
    const frame = encode(event, data);
    for (const client of this.clients) {
      if (client.role === role && client.ws.readyState === client.ws.OPEN) client.ws.send(frame);
    }
  }

  count(role: Role): number {
    let n = 0;
    for (const client of this.clients) if (client.role === role) n += 1;
    return n;
  }

  /** Heartbeat round trips per connection: the quick way to tell a slow network from a slow game. */
  netStats(): { id: number; role: Role; rttMs: number }[] {
    return [...this.clients].map(({ id, role, rttMs }) => ({ id, role, rttMs }));
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const client of this.clients) client.ws.terminate();
    this.wss.close();
  }

  private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname !== WS_PATH) {
      socket.destroy();
      return;
    }
    const role = url.searchParams.get('role');
    if (!isRole(role)) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    if (!this.allow(request, role)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    this.wss.handleUpgrade(request, socket, head, (ws) => this.accept(ws, role));
  }

  private accept(ws: WebSocket, role: Role): void {
    const client: Client = { id: this.nextId++, role, ws, lastSeen: Date.now(), pingAt: 0, rttMs: -1 };
    this.clients.add(client);

    ws.on('message', (raw, isBinary) => {
      client.lastSeen = Date.now();
      if (isBinary) return;
      const envelope = decode(raw.toString());
      if (envelope?.t === PONG && client.pingAt > 0) {
        client.rttMs = client.lastSeen - client.pingAt;
        client.pingAt = 0;
      }
      if (!envelope || envelope.t === PONG) return;
      const handler = this.handlers.get(`${role}:${envelope.t}`);
      if (!handler) return;
      try {
        handler(client, envelope.d);
      } catch (error) {
        // One bad message must never take the booth down.
        console.error(`[ws] handler ${role}:${envelope.t} failed`, error);
      }
    });
    ws.on('close', () => {
      if (!this.clients.delete(client)) return;
      for (const handler of this.disconnectHandlers) handler(client);
    });
    ws.on('error', (error) => console.error(`[ws] client ${client.id} (${role})`, error.message));

    for (const handler of this.connectHandlers) handler(client);
  }

  private beat(): void {
    const now = Date.now();
    for (const client of this.clients) {
      if (now - client.lastSeen > this.timeoutMs) client.ws.terminate();
      else {
        if (client.pingAt === 0) client.pingAt = now;
        this.send(client, PING);
      }
    }
  }
}
