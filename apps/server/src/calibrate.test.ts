import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { SHAPE_IDS, type Glyph } from '@sb/shared';
import { loadTemplates } from '@sb/shared/node';
import { registerCalibrate, type CalibrateInfo } from './calibrate';
import { loadData } from './data';

const data = loadData();
const cleanup: (() => void)[] = [];

afterEach(() => {
  for (const done of cleanup.splice(0)) done();
});

async function start(): Promise<{ base: string; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-calibrate-'));
  const web = express();
  registerCalibrate(web, data, dir);
  const server: Server = createServer(web);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/calibrate`, dir };
}

const glyph: Glyph = { strokes: [[0, 0, 128, 128, 255, 255]] };
const post = (url: string, body: unknown): Promise<Response> =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('/api/calibrate', () => {
  it('appends samples to data/templates/<shape>.json and undoes the last one', async () => {
    const { base, dir } = await start();
    expect(await (await post(`${base}/bang`, { glyph })).json()).toEqual({ shape: 'bang', samples: 1 });
    expect(await (await post(`${base}/bang`, { glyph })).json()).toEqual({ shape: 'bang', samples: 2 });
    expect(loadTemplates(dir).bang).toEqual([glyph, glyph]);
    expect(JSON.parse(readFileSync(join(dir, 'templates', 'bang.json'), 'utf8'))).toEqual({
      shape: 'bang',
      samples: [glyph, glyph],
    });

    const undo = await fetch(`${base}/bang/last`, { method: 'DELETE' });
    expect(await undo.json()).toEqual({ shape: 'bang', samples: 1 });
    expect(loadTemplates(dir).bang).toEqual([glyph]);
  });

  it('rejects unknown shapes and broken glyphs', async () => {
    const { base, dir } = await start();
    expect((await post(`${base}/nope`, { glyph })).status).toBe(404);
    expect((await post(`${base}/bang`, { glyph: { strokes: [[999]] } })).status).toBe(400);
    expect((await post(`${base}/bang`, {})).status).toBe(400);
    expect(loadTemplates(dir)).toEqual({});
  });

  it('serves templates, shapes and the scoring numbers', async () => {
    const { base } = await start();
    await post(`${base}/sigma`, { glyph });
    const info = (await (await fetch(base)).json()) as CalibrateInfo;
    expect(info.templates).toEqual({ sigma: [glyph] });
    expect(info.shapes).toHaveLength(SHAPE_IDS.length);
    expect(info.shapes.find((s) => s.shape === 'lambda')?.symbol).toBe('λ');
    expect(info.characters.find((c) => c.id === 'leo')?.shapes).toEqual(['shr', 'ushr']);
    expect(info.scoring).toEqual(data.event.scoring);
    expect(info.drawing).toEqual(data.event.drawing);
  });
});
