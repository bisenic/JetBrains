import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { decode, encode, type Envelope, type Role } from '@sb/shared';
import { startApp, type App, type AppOptions } from './app';
import { loadData } from './data';

// Deathmatch only: these tests are about sockets and the lobby, not the modes (see game.test.ts for those).
const loaded = loadData();
const data = { ...loaded, event: { ...loaded.event, enabledModes: ['deathmatch' as const] } };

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
    // A plain server is never marked as owned by the screen (the Godot screen must not adopt or stop it).
    expect(await health.json()).toEqual({ ok: true, phones: 0, screens: 0, pid: process.pid, exitWithScreen: false });

    const qr = await fetch(`http://127.0.0.1:${port}/qr.png`);
    expect(qr.headers.get('content-type')).toBe('image/png');
    const bytes = new Uint8Array(await qr.arrayBuffer());
    expect([...bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]); // "PNG"
  });

  it('health tells the Godot screen when the server was started for it', async () => {
    const { port } = await start({ exitWithScreen: true });
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(await health.json()).toMatchObject({ exitWithScreen: true, pid: process.pid });
  });

  it('the QR and the screens follow the public link, and fall back to the LAN address', async () => {
    const started = await start();
    const { port, lanUrl } = started;
    const join = async (): Promise<unknown> => (await fetch(`http://127.0.0.1:${port}/api/join`)).json();
    expect(started.joinUrl).toBe(lanUrl);
    expect(await join()).toEqual({ joinUrl: lanUrl, lanUrl, publicUrl: null });

    const screen = client('screen', port);
    expect(await screen.next()).toMatchObject({ t: 'config', d: { joinUrl: lanUrl } });
    await screen.next(); // phase
    await screen.next(); // lobby

    const publicUrl = 'https://quiet-river-one.trycloudflare.com';
    started.setPublicUrl(publicUrl);
    expect(started.joinUrl).toBe(publicUrl);
    expect(await screen.next()).toMatchObject({ t: 'config', d: { joinUrl: publicUrl } });
    expect(await join()).toEqual({ joinUrl: publicUrl, lanUrl, publicUrl });

    started.setPublicUrl(undefined);
    expect(await screen.next()).toMatchObject({ t: 'config', d: { joinUrl: lanUrl } });
  });

  it('through the public link only phones get in: no operator panel, no screen', async () => {
    const { port } = await start();
    const viaTunnel = (role: Role) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=${role}`, { headers: { 'cf-connecting-ip': '203.0.113.7' } });
      sockets.push(ws);
      return new Promise<string>((resolve) => {
        ws.once('open', () => resolve('open'));
        ws.once('error', (error) => resolve(error.message));
      });
    };
    expect(await viaTunnel('phone')).toBe('open');
    expect(await viaTunnel('admin')).toContain('403');
    expect(await viaTunnel('screen')).toContain('403');
    await client('admin', port).opened; // straight from the booth: fine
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
    expect(await screen.next()).toEqual({ t: 'config', d: { eventName: data.event.eventName, joinUrl, arena: data.event.arena.name } });
    expect(await screen.next()).toEqual({ t: 'phase', d: { phase: 'attract', endsAt: 0 } });
    expect(await screen.next()).toEqual({ t: 'lobby', d: { players: [] } });

    const phone = client('phone', port);
    await phone.opened;
    phone.send('join', { name: '  Ada  ' });
    const welcome = (await phone.next()) as { t: string; d: { id: string; token: string; color: string } };
    expect(welcome.t).toBe('welcome');
    expect(welcome.d.id).toBe('p1');
    expect(welcome.d.token).toMatch(/^[0-9a-f-]{36}$/);
    expect(await phone.next()).toEqual({ t: 'phase', d: { phase: 'attract', endsAt: 0 } });
    const lobby = { t: 'lobby', d: { players: [{ id: 'p1', name: 'Ada', color: welcome.d.color }] } };
    expect(await screen.next()).toEqual(lobby);

    // A dropped phone keeps its place (30 s grace), and the token brings the same player back.
    phone.ws.close();
    await phone.closed;
    const again = client('phone', port);
    await again.opened;
    again.send('join', { name: 'Ada', token: welcome.d.token });
    expect(await again.next()).toMatchObject({ t: 'welcome', d: { id: 'p1', token: welcome.d.token } });
    expect(await screen.next()).toEqual(lobby);
  });

  it('two phones pick, say ready, and the round reaches the screen', async () => {
    const { port } = await start();
    const screen = client('screen', port);
    const phones = [client('phone', port), client('phone', port)];
    const until = async (from: { next(): Promise<Envelope> }, event: string): Promise<Envelope> => {
      for (;;) {
        const envelope = await from.next();
        if (envelope.t === event) return envelope;
      }
    };
    // The lobby: join, take a fighter, say ready. Then the operator's screen says `start`.
    const picks = data.event.enabledCharacters.slice(0, 2);
    for (const [i, phone] of phones.entries()) {
      await phone.opened;
      phone.send('join', { name: 'Bot ' + i });
      await until(phone, 'lobbyState');
      phone.send('pickCharacter', { id: picks[i] });
      phone.send('ready', { ready: true });
    }
    for (;;) {
      const lobby = (await until(screen, 'lobby')).d as { players: { ready?: boolean }[] };
      if (lobby.players.filter((p) => p.ready).length === 2) break;
    }
    screen.send('start', {});

    const snapshot = (await until(screen, 'snapshot')).d as { players: { id: string }[]; timeLeft: number };
    expect(snapshot.players.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(snapshot.timeLeft).toBeGreaterThan(0);

    phones[0]?.send('draw', { glyph: { strokes: [[0, 0, 255, 255]] }, localScore: 88 });
    expect((await until(phones[0]!, 'drawResult')).d).toMatchObject({ score: 88, fizzle: false });
    expect((await until(screen, 'glyph')).d).toMatchObject({ playerId: 'p1', id: 'g1' });
    expect((await until(phones[0]!, 'me')).d).toMatchObject({ loaded: [{ charges: expect.any(Number) }] });

    // The operator pauses from the screen; when that screen goes away the round goes on by itself.
    screen.send('pause', { paused: true });
    for (;;) {
      const phase = (await until(phones[1]!, 'phase')).d as { phase: string; paused?: boolean };
      if (phase.phase === 'playing' && phase.paused) break;
    }
    screen.ws.close();
    for (;;) {
      const phase = (await until(phones[1]!, 'phase')).d as { phase: string; paused?: boolean };
      if (phase.phase === 'playing' && !phase.paused) break;
    }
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
    expect(await phone.next()).toMatchObject({ t: 'phase' });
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
