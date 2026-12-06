import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/**
 * The public join link: an HTTPS address that reaches this server from ANY network (venue Wi-Fi with client
 * isolation, another Wi-Fi, mobile data). A LAN address in the QR only works for phones on the very same network,
 * and only when that network lets devices talk to each other, so the booth cannot rely on it.
 *
 * Default: a Cloudflare quick tunnel (`cloudflared tunnel --url http://127.0.0.1:<port>`). cloudflared only makes
 * outbound connections, so no firewall rule, port forward or router setting is involved.
 * `SB_PUBLIC_URL` instead names a fixed address (a named tunnel, a reverse proxy) that somebody else keeps up.
 *
 * The link is only handed out (`onChange(url)`) after a request through it came back from this very server, and it
 * is taken back (`onChange(undefined)`: the QR falls back to the LAN address) when it stops answering.
 */

/** The running tunnel program, reduced to what `PublicLink` needs (tests pass a fake). */
export interface TunnelProcess {
  /** Every line the program prints (stdout and stderr). */
  onLine(handler: (line: string) => void): void;
  /** `missing` = the program is not installed: trying again cannot help. */
  onExit(handler: (reason: string, missing: boolean) => void): void;
  kill(): void;
}

export interface PublicLinkOptions {
  /** The local port the game server listens on. */
  port: number;
  /** A fixed public address. With it no tunnel process is started, the address is only watched. */
  fixedUrl?: string;
  onChange: (url: string | undefined) => void;
  /** Default: cloudflared. */
  launch?: (port: number) => TunnelProcess;
  /** True when `<url>/healthz` is answered by this very process. Default: an HTTPS request through the link. */
  probe?: (url: string) => Promise<boolean>;
  log?: (message: string) => void;
}

/** How often the link is checked: quickly until it answers, calmly once it is up. */
export const PROBE_PENDING_MS = 2000;
export const PROBE_LIVE_MS = 10_000;
/** A live link that failed this many checks in a row is taken out of the QR. */
export const FAILURES_BEFORE_DOWN = 3;
/** A tunnel that has not produced a working link for this long is restarted (it gets a new address). */
export const RESTART_AFTER_MS = 60_000;
/** Wait before starting the tunnel again after it exited; the last value repeats. */
export const RELAUNCH_BACKOFF_MS = [1000, 3000, 10_000, 30_000] as const;

const QUICK_TUNNEL_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

/** The quick-tunnel address in one line of cloudflared output, if there is one. */
export function parseTunnelUrl(line: string): string | undefined {
  return QUICK_TUNNEL_URL.exec(line)?.[0].toLowerCase();
}

/** `https://host[:port]` without path, or undefined when the text is not an http(s) address. */
export function normalizePublicUrl(text: string | undefined): string | undefined {
  const raw = text?.trim();
  if (!raw) return undefined;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    return `${url.protocol}//${url.host}`;
  } catch {
    return undefined;
  }
}

export class PublicLink {
  /** The address handed out right now. Undefined = phones get the LAN address. */
  url: string | undefined;
  /** Why there is no public link, for the operator (`/api/join`, the start log). Empty while it works. */
  problem = 'starting';

  private readonly options: PublicLinkOptions;
  private readonly launch: (port: number) => TunnelProcess;
  private readonly probe: (url: string) => Promise<boolean>;
  private readonly log: (message: string) => void;
  private process: TunnelProcess | undefined;
  /** The address the tunnel announced (or the fixed one). It becomes `url` once a probe passed. */
  private candidate: string | undefined;
  private failures = 0;
  private relaunches = 0;
  /** When the current tunnel process started, or when its link last worked. */
  private pendingSince = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private relaunchTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private probing = false;

  constructor(options: PublicLinkOptions) {
    this.options = options;
    this.launch = options.launch ?? ((port) => launchCloudflared(cloudflaredPath(), port));
    this.probe = options.probe ?? probeSelf;
    this.log = options.log ?? ((message) => console.log(message));
  }

  start(): void {
    const fixed = this.options.fixedUrl;
    if (fixed) {
      this.candidate = fixed;
      this.pendingSince = Date.now();
      this.schedule(0);
    } else {
      this.startTunnel();
    }
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.relaunchTimer);
    const running = this.process;
    this.process = undefined;
    running?.kill();
  }

  private startTunnel(): void {
    if (this.stopped) return;
    this.candidate = undefined;
    this.pendingSince = Date.now();
    const tunnel = this.launch(this.options.port);
    this.process = tunnel;
    tunnel.onLine((line) => {
      if (tunnel !== this.process) return;
      const found = parseTunnelUrl(line);
      if (!found || found === this.candidate) return;
      this.candidate = found;
      this.failures = 0;
      this.schedule(PROBE_PENDING_MS); // the new name needs a moment to appear in DNS
    });
    tunnel.onExit((reason, missing) => {
      if (tunnel !== this.process) return;
      this.process = undefined;
      this.candidate = undefined;
      clearTimeout(this.timer);
      if (missing) {
        this.problem = 'cloudflared is not installed (run `pnpm tunnel:install`)';
        this.log(
          '[public link] OFF: cloudflared is not installed, so the QR only works for phones on the same network.\n' +
            '              Run `pnpm tunnel:install` once (needs internet), then start the game again.',
        );
        this.setUrl(undefined);
        return;
      }
      this.problem = `the tunnel stopped (${reason})`;
      this.setUrl(undefined);
      const delay = RELAUNCH_BACKOFF_MS[Math.min(this.relaunches, RELAUNCH_BACKOFF_MS.length - 1)] ?? 30_000;
      this.relaunches += 1;
      this.log(`[public link] the tunnel stopped (${reason}). Starting it again in ${delay / 1000} s.`);
      this.relaunchTimer = setTimeout(() => this.startTunnel(), delay);
    });
    this.schedule(PROBE_PENDING_MS);
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.check(), delayMs);
  }

  private async check(): Promise<void> {
    if (this.stopped || this.probing) return;
    const candidate = this.candidate;
    const tunnel = this.process;
    let ok = false;
    if (candidate) {
      this.probing = true;
      try {
        ok = await this.probe(candidate);
      } catch {
        ok = false;
      }
      this.probing = false;
      // The tunnel was restarted or stopped while the request was on its way: this answer is about the past.
      if (this.stopped) return;
      if (candidate !== this.candidate || tunnel !== this.process) {
        if (this.process || this.options.fixedUrl) this.schedule(PROBE_PENDING_MS);
        return;
      }
    }

    if (ok && candidate) {
      this.failures = 0;
      this.relaunches = 0;
      this.pendingSince = Date.now();
      this.problem = '';
      this.setUrl(candidate);
      this.schedule(PROBE_LIVE_MS);
      return;
    }

    this.failures += 1;
    if (this.url && this.failures >= FAILURES_BEFORE_DOWN) {
      this.problem = 'the link stopped answering (no internet on this computer?)';
      this.log(`[public link] DOWN: ${this.url} stopped answering. The QR shows the LAN address until it is back.`);
      this.setUrl(undefined);
    }
    if (!this.url) {
      if (this.problem === '' || this.problem === 'starting') {
        this.problem = candidate ? 'waiting for the link to answer' : 'waiting for the tunnel to start';
      }
      if (tunnel && Date.now() - this.pendingSince >= RESTART_AFTER_MS) {
        // Its `onExit` starts a new one. A stuck tunnel is cheap to replace, and the old address is dead anyway.
        this.log('[public link] no working link for a while: restarting the tunnel.');
        tunnel.kill();
        return;
      }
    }
    this.schedule(this.url ? PROBE_LIVE_MS : PROBE_PENDING_MS);
  }

  private setUrl(next: string | undefined): void {
    if (this.url === next) return;
    this.url = next;
    this.options.onChange(next);
  }
}

/** Is the address answered by this very server? A stale tunnel or a captive portal page does not pass. */
async function probeSelf(url: string): Promise<boolean> {
  const response = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) return false;
  const body = (await response.json()) as { ok?: unknown; pid?: unknown };
  return body.ok === true && body.pid === process.pid;
}

/** Where `pnpm tunnel:install` puts the program: `<repo>/tools/cloudflared[.exe]`. */
export function localCloudflared(): string {
  // Two levels below `apps/server` both from `src/` (tsx) and from `dist/server.mjs`.
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  return join(root, 'tools', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
}

/** `SB_CLOUDFLARED`, else the copy in `tools/`, else whatever `cloudflared` is on the PATH. */
export function cloudflaredPath(env: NodeJS.ProcessEnv = process.env, local: string = localCloudflared()): string {
  if (env.SB_CLOUDFLARED) return env.SB_CLOUDFLARED;
  return existsSync(local) ? local : 'cloudflared';
}

function launchCloudflared(binary: string, port: number): TunnelProcess {
  const child = spawn(binary, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const lineHandlers: ((line: string) => void)[] = [];
  const exitHandlers: ((reason: string, missing: boolean) => void)[] = [];
  let exited = false;
  const exit = (reason: string, missing: boolean): void => {
    if (exited) return;
    exited = true;
    for (const handler of exitHandlers) handler(reason, missing);
  };
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (line) => {
      for (const handler of lineHandlers) handler(line);
    });
  }
  child.on('error', (error: NodeJS.ErrnoException) => exit(error.message, error.code === 'ENOENT'));
  child.on('exit', (code, signal) => exit(signal ? `signal ${signal}` : `exit code ${code}`, false));
  return {
    onLine: (handler) => void lineHandlers.push(handler),
    onExit: (handler) => void exitHandlers.push(handler),
    kill: () => void child.kill(),
  };
}
