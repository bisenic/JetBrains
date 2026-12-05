/** WebSocket origin chosen at boot (app only). Undefined on the web: `connect` then uses the page's own host. */
let origin: string | undefined;

export function setServerOrigin(value: string): void {
  origin = value;
}

export function serverOrigin(): string | undefined {
  return origin;
}
