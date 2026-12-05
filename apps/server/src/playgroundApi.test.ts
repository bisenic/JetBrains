import { afterEach, describe, expect, it } from 'vitest';
import { startApp, type App, type AppOptions } from './app';
import { loadData } from './data';

const data = loadData();
let app: App | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(options: Partial<AppOptions>): Promise<string> {
  app = await startApp({ port: 0, dev: true, host: '127.0.0.1', data, ...options });
  return `http://127.0.0.1:${app.port}/api/playground`;
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('playground API', () => {
  it('does not exist on a server without the playground', async () => {
    const url = await start({ playground: false });
    expect((await fetch(url)).status).toBe(404);
    expect((await post(url, { token: 'x', action: 'enter' })).status).toBe(404);
  });

  it('a joined phone drives the playground by its token', async () => {
    const url = await start({ playground: true });
    const member = app?.game.join({ name: 'Ana' }, Date.now(), () => undefined);
    if (!member) throw new Error('no member');

    const idle = await fetch(`${url}?token=${member.token}`);
    expect(idle.headers.get('access-control-allow-origin')).toBe('*'); // the Android app's page is another origin
    expect(await idle.json()).toMatchObject({ active: false, characters: data.event.enabledCharacters });

    const picked = await post(url, { token: member.token, action: 'character', id: 'storm' });
    expect(await picked.json()).toMatchObject({ active: true, mode: 'deathmatch', character: 'storm' });
    expect(app?.game.world?.fighter(member.id)?.character.id).toBe('storm');

    expect(await (await post(url, { token: member.token, action: 'bugs', count: 5 })).json()).toMatchObject({ bugs: 5 });
    expect((await post(url, { token: member.token, action: 'fly' })).status).toBe(400);
    expect((await post(url, { token: 'somebody else', action: 'exit' })).status).toBe(403);
    expect((await fetch(url, { method: 'OPTIONS' })).status).toBe(204);
  });
});
