/** Where the app should connect: parsed from the booth QR (`http://<LAN-IP>:<port>`) or typed by hand. */
export interface ServerTarget {
  /** `http://192.168.1.20:3000` */
  http: string;
  /** `ws://192.168.1.20:3000`, what `connect(role, { origin })` takes. */
  ws: string;
}

export const DEFAULT_PORT = 3000;
export const SERVER_KEY = 'sb.server';

/** Accepts `192.168.1.20`, `192.168.1.20:3000`, `http://host:3000/anything`. Returns undefined when it is not a host. */
export function parseServer(input: string): ServerTarget | undefined {
  const text = input.trim();
  if (!text) return undefined;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (!url.hostname) return undefined;
  const secure = url.protocol === 'https:';
  const host = url.port ? url.host : secure ? url.host : `${url.hostname}:${DEFAULT_PORT}`;
  return { http: `${url.protocol}//${host}`, ws: `${secure ? 'wss:' : 'ws:'}//${host}` };
}
