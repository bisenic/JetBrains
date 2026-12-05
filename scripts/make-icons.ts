// Placeholder PWA icons (no external assets): dark tile with a pink-to-orange lambda-ish chevron.
// Run: pnpm tsx scripts/make-icons.ts   (writes apps/controller/public/icons/*.png)
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

/** Distance from point to segment, in unit coordinates. */
function dist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

function png(size: number): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      // lambda: long stroke top-left to bottom-right, short stroke from the middle to bottom-left
      const d = Math.min(dist(u, v, 0.3, 0.2, 0.72, 0.8), dist(u, v, 0.5, 0.5, 0.28, 0.8));
      const edge = Math.max(0, Math.min(1, (0.075 - d) * size * 0.5));
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const mix = (a: number, b: number): number => Math.round(a + (b - a) * v);
      raw[o] = Math.round(0x0d + (mix(0xff, 0xfc) - 0x0d) * edge);
      raw[o + 1] = Math.round(0x0d + (mix(0x31, 0x80) - 0x0d) * edge);
      raw[o + 2] = Math.round(0x12 + (mix(0x8c, 0x1d) - 0x12) * edge);
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const dir = new URL('../apps/controller/public/icons/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const [file, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]] as const) {
  writeFileSync(new URL(file, dir), png(size));
}
