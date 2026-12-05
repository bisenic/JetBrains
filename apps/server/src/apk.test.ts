import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { registerApk } from './apk';

let server: Server | undefined;
let dir: string | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

async function get(file: string): Promise<Response> {
  const web = express();
  registerApk(web, file);
  server = await new Promise<Server>((resolve) => {
    const s = web.listen(0, () => resolve(s));
  });
  return fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/app.apk`);
}

describe('/app.apk', () => {
  it('is 404 when the APK is not built', async () => {
    dir = mkdtempSync(join(tmpdir(), 'sb-apk-'));
    const res = await get(join(dir, 'missing.apk'));
    expect(res.status).toBe(404);
  });

  it('serves the file with the Android package type', async () => {
    dir = mkdtempSync(join(tmpdir(), 'sb-apk-'));
    const file = join(dir, 'app.apk');
    writeFileSync(file, 'PK-fake-apk');
    const res = await get(file);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(await res.text()).toBe('PK-fake-apk');
  });
});
