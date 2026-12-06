import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FAILURES_BEFORE_DOWN,
  PROBE_LIVE_MS,
  PROBE_PENDING_MS,
  PublicLink,
  RELAUNCH_BACKOFF_MS,
  RESTART_AFTER_MS,
  cloudflaredPath,
  normalizePublicUrl,
  parseTunnelUrl,
  type TunnelProcess,
} from './publicLink';

/** A tunnel program the test drives by hand. */
class FakeTunnel implements TunnelProcess {
  killed = false;
  private lineHandler: (line: string) => void = () => undefined;
  private exitHandler: (reason: string, missing: boolean) => void = () => undefined;
  onLine(handler: (line: string) => void): void {
    this.lineHandler = handler;
  }
  onExit(handler: (reason: string, missing: boolean) => void): void {
    this.exitHandler = handler;
  }
  kill(): void {
    this.killed = true;
    this.exit('killed');
  }
  print(line: string): void {
    this.lineHandler(line);
  }
  exit(reason: string, missing = false): void {
    this.exitHandler(reason, missing);
  }
}

const URL_A = 'https://quiet-river-one.trycloudflare.com';
const URL_B = 'https://loud-hill-two.trycloudflare.com';

function setup(options: { fixedUrl?: string } = {}) {
  const tunnels: FakeTunnel[] = [];
  const changes: (string | undefined)[] = [];
  const reachable = new Set<string>();
  const link = new PublicLink({
    port: 3000,
    fixedUrl: options.fixedUrl,
    launch: () => {
      const tunnel = new FakeTunnel();
      tunnels.push(tunnel);
      return tunnel;
    },
    probe: (url) => Promise.resolve(reachable.has(url)),
    onChange: (url) => changes.push(url),
    log: () => undefined,
  });
  return { link, tunnels, changes, reachable };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('parseTunnelUrl', () => {
  it('finds the quick-tunnel address in cloudflared output', () => {
    expect(parseTunnelUrl('2026-12-06T05:00:00Z INF |  https://Quiet-River-One.trycloudflare.com   |')).toBe(URL_A);
    expect(parseTunnelUrl('INF Requesting new quick Tunnel on trycloudflare.com...')).toBeUndefined();
    expect(parseTunnelUrl('INF see https://developers.cloudflare.com/cloudflare-one/')).toBeUndefined();
  });
});

describe('normalizePublicUrl', () => {
  it('keeps scheme and host, drops the path, and assumes https', () => {
    expect(normalizePublicUrl(' https://play.example.com/join?x=1 ')).toBe('https://play.example.com');
    expect(normalizePublicUrl('play.example.com')).toBe('https://play.example.com');
    expect(normalizePublicUrl('')).toBeUndefined();
    expect(normalizePublicUrl(undefined)).toBeUndefined();
    expect(normalizePublicUrl('ftp://x')).toBeUndefined();
  });
});

describe('cloudflaredPath', () => {
  it('env first, then the copy in tools/, then the PATH', () => {
    expect(cloudflaredPath({ SB_CLOUDFLARED: 'C:/cf.exe' }, 'nope')).toBe('C:/cf.exe');
    expect(cloudflaredPath({}, import.meta.filename)).toBe(import.meta.filename); // any file that exists
    expect(cloudflaredPath({}, 'no/such/file')).toBe('cloudflared');
  });
});

describe('PublicLink', () => {
  it('hands the address out only after a request through it reached this server', async () => {
    const { link, tunnels, changes, reachable } = setup();
    link.start();
    tunnels[0]?.print(`INF |  ${URL_A}  |`);
    await vi.advanceTimersByTimeAsync(PROBE_PENDING_MS * 3);
    expect(changes).toEqual([]); // announced, but not answering yet (DNS, the edge)
    expect(link.problem).toBe('waiting for the link to answer');

    reachable.add(URL_A);
    await vi.advanceTimersByTimeAsync(PROBE_PENDING_MS);
    expect(changes).toEqual([URL_A]);
    expect(link.url).toBe(URL_A);
    expect(link.problem).toBe('');
    link.stop();
  });

  it('falls back to the LAN address when the link stops answering, and comes back by itself', async () => {
    const { link, tunnels, changes, reachable } = setup();
    reachable.add(URL_A);
    link.start();
    tunnels[0]?.print(URL_A);
    await vi.advanceTimersByTimeAsync(PROBE_PENDING_MS);
    expect(changes).toEqual([URL_A]);

    reachable.delete(URL_A); // the laptop lost its internet
    await vi.advanceTimersByTimeAsync(PROBE_LIVE_MS * (FAILURES_BEFORE_DOWN - 1));
    expect(changes).toEqual([URL_A]); // one hiccup does not flip the QR
    await vi.advanceTimersByTimeAsync(PROBE_LIVE_MS);
    expect(changes).toEqual([URL_A, undefined]);

    reachable.add(URL_A);
    await vi.advanceTimersByTimeAsync(PROBE_PENDING_MS);
    expect(changes).toEqual([URL_A, undefined, URL_A]);
    expect(tunnels).toHaveLength(1); // same tunnel, same address
    link.stop();
  });

  it('starts the tunnel again when it exits, with the new address', async () => {
    const { link, tunnels, changes, reachable } = setup();
    reachable.add(URL_A).add(URL_B);
    link.start();
    tunnels[0]?.print(URL_A);
    await vi.advanceTimersByTimeAsync(PROBE_PENDING_MS);

    tunnels[0]?.exit('exit code 1');
    expect(changes).toEqual([URL_A, undefined]);
    await vi.advanceTimersByTimeAsync(RELAUNCH_BACKOFF_MS[0]);
    expect(tunnels).toHaveLength(2);
    tunnels[1]?.print(URL_B);
    await vi.advanceTimersByTimeAsync(PROBE_PENDING_MS);
    expect(changes).toEqual([URL_A, undefined, URL_B]);
    link.stop();
  });

  it('replaces a tunnel that never produces a working link', async () => {
    const { link, tunnels, changes } = setup();
    link.start();
    tunnels[0]?.print(URL_A); // never reachable
    await vi.advanceTimersByTimeAsync(RESTART_AFTER_MS + PROBE_PENDING_MS);
    expect(tunnels[0]?.killed).toBe(true);
    await vi.advanceTimersByTimeAsync(RELAUNCH_BACKOFF_MS[0]);
    expect(tunnels).toHaveLength(2);
    expect(changes).toEqual([]);
    link.stop();
  });

  it('does not keep trying when cloudflared is not installed', async () => {
    const { link, tunnels, changes } = setup();
    link.start();
    tunnels[0]?.exit('spawn cloudflared ENOENT', true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(tunnels).toHaveLength(1);
    expect(changes).toEqual([]);
    expect(link.problem).toContain('pnpm tunnel:install');
    link.stop();
  });

  it('watches a fixed address without starting a tunnel', async () => {
    const { link, tunnels, changes, reachable } = setup({ fixedUrl: 'https://play.example.com' });
    link.start();
    await vi.advanceTimersByTimeAsync(PROBE_PENDING_MS * 2);
    expect(changes).toEqual([]);
    reachable.add('https://play.example.com');
    await vi.advanceTimersByTimeAsync(PROBE_PENDING_MS);
    expect(changes).toEqual(['https://play.example.com']);
    expect(tunnels).toHaveLength(0);
    link.stop();
  });

  it('stop kills the tunnel and nothing runs afterwards', async () => {
    const { link, tunnels, changes, reachable } = setup();
    reachable.add(URL_A);
    link.start();
    tunnels[0]?.print(URL_A);
    link.stop();
    await vi.advanceTimersByTimeAsync(RESTART_AFTER_MS * 2);
    expect(tunnels[0]?.killed).toBe(true);
    expect(tunnels).toHaveLength(1);
    expect(changes).toEqual([]);
  });
});
