import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connect, type WebSocketLike } from './client';
import { decode, encode } from './protocol';

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  // Test helpers: what the network would do.
  serverOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
  serverSend(t: string, d?: unknown): void {
    this.onmessage?.({ data: encode(t, d) });
  }
  serverClose(): void {
    this.readyState = 3;
    this.onclose?.({});
  }
}

interface In {
  welcome: { id: string };
}
interface Out {
  join: { name: string };
}

function setup(timeoutMs = 15000) {
  const sockets: FakeSocket[] = [];
  const client = connect<In, Out>('phone', {
    origin: 'ws://host:3000/',
    timeoutMs,
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
  });
  const last = (): FakeSocket => {
    const socket = sockets.at(-1);
    if (!socket) throw new Error('no socket');
    return socket;
  };
  return { client, sockets, last };
}

describe('shared WebSocket client', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('builds the endpoint url from origin and role', () => {
    const { last } = setup();
    expect(last().url).toBe('ws://host:3000/ws?role=phone');
  });

  it('reports status and sends only while open', () => {
    const { client, last } = setup();
    const seen: string[] = [];
    client.onStatus((status) => seen.push(status));

    expect(client.status).toBe('connecting');
    expect(client.send('join', { name: 'a' })).toBe(false);

    last().serverOpen();
    expect(client.status).toBe('connected');
    expect(client.send('join', { name: 'a' })).toBe(true);
    expect(decode(last().sent[0] ?? '')).toEqual({ t: 'join', d: { name: 'a' } });
    expect(seen).toEqual(['connected']);
  });

  it('dispatches events to on() and onAny(), and unsubscribes', () => {
    const { client, last } = setup();
    const welcome = vi.fn();
    const any = vi.fn();
    const off = client.on('welcome', welcome);
    client.onAny(any);
    last().serverOpen();

    last().serverSend('welcome', { id: 'p1' });
    last().serverSend('other', { x: 1 });
    expect(welcome).toHaveBeenCalledExactlyOnceWith({ id: 'p1' });
    expect(any).toHaveBeenCalledTimes(2);

    off();
    last().serverSend('welcome', { id: 'p2' });
    expect(welcome).toHaveBeenCalledTimes(1);
  });

  it('answers ping with pong and does not surface it', () => {
    const { client, last } = setup();
    const any = vi.fn();
    client.onAny(any);
    last().serverOpen();
    last().serverSend('ping');
    expect(last().sent).toEqual([encode('pong')]);
    expect(any).not.toHaveBeenCalled();
  });

  it('ignores garbage frames', () => {
    const { client, last } = setup();
    const any = vi.fn();
    client.onAny(any);
    last().serverOpen();
    last().onmessage?.({ data: 'not json' });
    last().onmessage?.({ data: '{"d":1}' });
    last().onmessage?.({ data: new Uint8Array(2) });
    expect(any).not.toHaveBeenCalled();
    expect(client.status).toBe('connected');
  });

  it('reconnects with 1 s, 2 s, 4 s, 5 s, 5 s backoff and resets after success', () => {
    const { client, sockets, last } = setup();
    last().serverOpen();

    for (const delay of [1000, 2000, 4000, 5000, 5000]) {
      const before = sockets.length;
      last().serverClose();
      expect(client.status).toBe('reconnecting');
      vi.advanceTimersByTime(delay - 1);
      expect(sockets.length).toBe(before);
      vi.advanceTimersByTime(1);
      expect(sockets.length).toBe(before + 1);
    }

    last().serverOpen();
    expect(client.status).toBe('connected');
    const before = sockets.length;
    last().serverClose();
    vi.advanceTimersByTime(1000);
    expect(sockets.length).toBe(before + 1);
  });

  it('reconnects when the server goes silent', () => {
    const { client, sockets, last } = setup(15000);
    last().serverOpen();
    vi.advanceTimersByTime(10000);
    last().serverSend('ping');
    vi.advanceTimersByTime(14999);
    expect(client.status).toBe('connected');
    vi.advanceTimersByTime(1);
    expect(client.status).toBe('reconnecting');
    expect(sockets[0]?.closed).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(sockets.length).toBe(2);
  });

  it('close() stops reconnecting', () => {
    const { client, sockets, last } = setup();
    last().serverOpen();
    client.close();
    expect(client.status).toBe('closed');
    expect(sockets[0]?.closed).toBe(true);
    vi.advanceTimersByTime(60000);
    expect(sockets.length).toBe(1);
    expect(client.send('join', { name: 'a' })).toBe(false);
  });
});
