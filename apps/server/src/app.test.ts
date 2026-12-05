import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { decode, encode, type Envelope, type Role } from '@sb/shared';
import { startApp, type App, type AppOptions } from './app';
import { loadData } from './data';

const data = loadData();

let app: App | undefined;
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate();
  await app?.close();
  app = undefined;
});

async function start(options: Partial<AppOptions> = {}): Promise<App> {
  app = await startApp({ port: 0, dev: true, host: '127.0.0.1', data, ...options });
  return app;
}

/** A raw test client that queues incoming envelopes so tests can await them in order. */
function client(role: Role | string, port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=${role}`);
  sockets.push(ws);
  const queue: Envelope[] = [];
  const waiters: ((envelope: Envelope) => void)[] = [];
  ws.on('message', (raw) => {
    const envelope = decode(raw.toString());
    if (!envelope) return;
    const waiter = waiters.shift();
    if (waiter) waiter(envelope);
    else queue.push(envelope);
  });
  return {
    ws,
    opened: new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    }),
    closed: new Promise<void>((resolve) => ws.once('close', () => resolve())),
    send: (t: string, d?: unknown) => ws.send(encode(t, d)),
    next: (): Promise<Envelope> => {
      const ready = queue.shift();
      return ready ? Promise.resolve(ready) : new Promise((resolve) => waiters.push(resolve));
    },
  };
}

describe('server skeleton', () => {
  it('serves health and the join QR as a PNG', async () => {
    const { port } = await start();
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(await health.json()).toEqual({ ok: true, phones: 0, screens: 0 });

    const qr = await fetch(`http://127.0.0.1:${port}/qr.png`);
    expect(qr.headers.get('content-type')).toBe('image/png');
    const bytes = new Uint8Array(await qr.arrayBuffer());
    expect([...bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]); // "PNG"
  });

  it('rejects an unknown role and a wrong path', async () => {
    const { port } = await start();
    await expect(client('hacker', port).opened).rejects.toThrow();
    const wrongPath = new WebSocket(`ws://127.0.0.1:${port}/nope?role=phone`);
    sockets.push(wrongPath);
    await expect(
      new Promise((resolve, reject) => {
        wrongPath.once('open', resolve);
        wrongPath.once('error', reject);
      }),
    ).rejects.toThrow();
  });

  it('phone join reaches the screen, and a token resumes the same player', async () => {
    const { port, joinUrl } = await start();

    const screen = client('screen', port);
    expect(await screen.next()).toEqual({
      t: 'config',
      d: { eventName: 'Syntax Brawl', joinUrl, arena: 'default' },
    });
    expect(await screen.next()).toEqual({ t: 'lobby', d: { players: [] } });

    const phone = client('phone', port);
    await phone.opened;
    phone.send('join', { name: '  Ada  ' });
    const welcome = (await phone.next()) as { t: string; d: { id: string; token: string; color: string } };
    expect(welcome.t).toBe('welcome');
    expect(welcome.d.id).toBe('p1');
    expect(welcome.d.token).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.next()).toEqual({
      t: 'lobby',
      d: { players: [{ id: 'p1', name: 'Ada', color: welcome.d.color }] },
    });

    phone.ws.close();
    expect(await screen.next()).toEqual({ t: 'lobby', d: { players: [] } });

    const again = client('phone', port);
    await again.opened;
    again.send('join', { name: 'Ada', token: welcome.d.token });
    expect(await again.next()).toMatchObject({ t: 'welcome', d: { id: 'p1', token: welcome.d.token } });
  });

  it('survives garbage and malformed join payloads', async () => {
    const { port } = await start();
    const phone = client('phone', port);
    await phone.opened;
    phone.ws.send('not json');
    phone.ws.send(Buffer.from([1, 2, 3]));
    phone.send('nonexistent', { a: 1 });
    phone.send('join', 42); // ignored
    phone.send('join', { name: '   ' });
    expect(await phone.next()).toMatchObject({ t: 'welcome', d: { id: 'p1' } });
  });

  it('pings, keeps clients that answer, and drops silent ones', async () => {
    const { port } = await start({ heartbeatIntervalMs: 20, heartbeatTimeoutMs: 80 });

    const silent = client('phone', port);
    const alive = client('admin', port);
    alive.ws.on('message', (raw) => {
      if (decode(raw.toString())?.t === 'ping') alive.send('pong');
    });

    expect(await silent.next()).toEqual({ t: 'ping', d: undefined });
    await silent.closed;
    expect(alive.ws.readyState).toBe(WebSocket.OPEN);
  });
});
