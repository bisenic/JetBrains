import { networkInterfaces } from 'node:os';

const VIRTUAL = /vethernet|virtual|vmware|vbox|wsl|docker|hyper-v|loopback|tailscale|zerotier|radmin|vpn|hamachi|bluetooth/i;

function score(name: string, address: string): number {
  let points = 0;
  if (!VIRTUAL.test(name)) points += 4;
  if (/^192\.168\./.test(address)) points += 2;
  else if (/^10\./.test(address) || /^172\.(1[6-9]|2\d|3[01])\./.test(address)) points += 1;
  // The laptop's own hotspot (Windows Mobile Hotspot, macOS Internet Sharing) beats the venue Wi-Fi:
  // phones on it reach the laptop directly.
  if (/^192\.168\.(137|2)\.1$/.test(address)) points += 1;
  if (/^169\.254\./.test(address)) points -= 8; // link-local: no DHCP, phones cannot reach it
  return points;
}

/**
 * The IPv4 address phones on the same Wi-Fi should use. `SB_HOST` overrides the guess.
 */
export function lanAddress(env: NodeJS.ProcessEnv = process.env, interfaces = networkInterfaces()): string {
  if (env.SB_HOST) return env.SB_HOST;
  return lanCandidates(interfaces)[0] ?? '127.0.0.1';
}

/** Every usable IPv4 address of this machine, best guess first (hotspot, then real Wi-Fi/Ethernet, then virtual). */
export function lanCandidates(interfaces = networkInterfaces()): string[] {
  const found: { address: string; points: number }[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      found.push({ address: item.address, points: score(name, item.address) });
    }
  }
  return found.sort((a, b) => b.points - a.points).map((item) => item.address);
}
