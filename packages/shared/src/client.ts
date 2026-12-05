import {
  HEARTBEAT_TIMEOUT_MS,
  PING,
  PONG,
  RECONNECT_BACKOFF_MS,
  WS_PATH,
  decode,
  encode,
  type Role,
} from './protocol';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

/** The part of the WebSocket API the client needs (browser, Android WebView and Node 22+ all have it). */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface ConnectOptions {
  /** Server origin, e.g. `ws://192.168.1.20:3000`. Default: the page's own host. */
  origin?: string;
  /** Override the socket (tests). Default: the global `WebSocket`. */
  createSocket?: (url: string) => WebSocketLike;
  backoffMs?: readonly number[];
  /** Reconnect when the server has been silent this long. */
  timeoutMs?: number;
}

/** `In` = events this client receives, `Out` = events it sends. */
export interface SocketClient<In, Out> {
  readonly status: ConnectionStatus;
  /** Subscribe to one event. Returns an unsubscribe function. */
  on<K extends keyof In & string>(event: K, handler: (data: In[K]) => void): () => void;
  /** Subscribe to every event (debugging, the fake screen). */
  onAny(handler: (event: string, data: unknown) => void): () => void;
  onStatus(handler: (status: ConnectionStatus) => void): () => void;
  /** Returns false if the socket is not open. Nothing is queued: resend state after a reconnect. */
  send<K extends keyof Out & string>(event: K, data: Out[K]): boolean;
  close(): void;
}

const OPEN = 1;

type Handler = (data: unknown) => void;

function defaultOrigin(): string {
  const loc = (globalThis as { location?: { protocol: string; host: string } }).location;
  if (!loc) throw new Error('connect(): pass options.origin when there is no page location');
  return `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}`;
}

function defaultSocket(url: string): WebSocketLike {
  const Ctor = (globalThis as { WebSocket?: new (url: string) => WebSocketLike }).WebSocket;
  if (!Ctor) throw new Error('connect(): no global WebSocket, pass options.createSocket');
  return new Ctor(url);
}

export function connect<In, Out>(role: Role, options: ConnectOptions = {}): SocketClient<In, Out> {
  const url = `${(options.origin ?? defaultOrigin()).replace(/\/+$/, '')}${WS_PATH}?role=${role}`;
  const createSocket = options.createSocket ?? defaultSocket;
  const backoff = options.backoffMs ?? RECONNECT_BACKOFF_MS;
  const timeoutMs = options.timeoutMs ?? HEARTBEAT_TIMEOUT_MS;

  const handlers = new Map<string, Set<Handler>>();
  const anyHandlers = new Set<(event: string, data: unknown) => void>();
  const statusHandlers = new Set<(status: ConnectionStatus) => void>();

  let status: ConnectionStatus = 'connecting';
  let socket: WebSocketLike | null = null;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;

  function setStatus(next: ConnectionStatus): void {
    if (status === next) return;
    status = next;
    for (const handler of [...statusHandlers]) handler(next);
  }

  function armWatchdog(ws: WebSocketLike): void {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => drop(ws), timeoutMs);
  }

  /** Give up on this socket and schedule the next attempt. */
  function drop(ws: WebSocketLike): void {
    if (ws !== socket) return;
    socket = null;
    clearTimeout(watchdog);
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try {
      ws.close();
    } catch {
      // already closed
    }
    if (status === 'closed') return;
    const delay = backoff[Math.min(attempt, backoff.length - 1)] ?? 1000;
    attempt += 1;
    setStatus('reconnecting');
    reconnectTimer = setTimeout(open, delay);
  }

  function open(): void {
    if (status === 'closed') return;
    let ws: WebSocketLike;
    try {
      ws = createSocket(url);
    } catch (error) {
      console.error('[ws] cannot create socket', error);
      setStatus('closed');
      return;
    }
    socket = ws;
    armWatchdog(ws);

    ws.onopen = () => {
      if (ws !== socket) return;
      attempt = 0;
      armWatchdog(ws);
      setStatus('connected');
    };
    ws.onmessage = (event) => {
      if (ws !== socket) return;
      armWatchdog(ws);
      if (typeof event.data !== 'string') return;
      const envelope = decode(event.data);
      if (!envelope) return;
      if (envelope.t === PING) {
        ws.send(encode(PONG));
        return;
      }
      for (const handler of [...anyHandlers]) handler(envelope.t, envelope.d);
      const set = handlers.get(envelope.t);
      if (set) for (const handler of [...set]) handler(envelope.d);
    };
    ws.onclose = () => drop(ws);
    ws.onerror = () => {
      // A close event always follows; reconnecting is handled there.
    };
  }

  open();

  return {
    get status() {
      return status;
    },
    on(event, handler) {
      let set = handlers.get(event);
      if (!set) handlers.set(event, (set = new Set()));
      const wrapped = handler as Handler;
      set.add(wrapped);
      return () => void set.delete(wrapped);
    },
    onAny(handler) {
      anyHandlers.add(handler);
      return () => void anyHandlers.delete(handler);
    },
    onStatus(handler) {
      statusHandlers.add(handler);
      return () => void statusHandlers.delete(handler);
    },
    send(event, data) {
      if (!socket || socket.readyState !== OPEN) return false;
      socket.send(encode(event, data));
      return true;
    },
    close() {
      setStatus('closed');
      clearTimeout(reconnectTimer);
      clearTimeout(watchdog);
      const ws = socket;
      socket = null;
      if (ws) {
        ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
        ws.close();
      }
    },
  };
}
