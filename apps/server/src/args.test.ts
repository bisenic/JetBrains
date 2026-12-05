import { describe, expect, it } from 'vitest';
import { parseServerArgs } from './args';

describe('parseServerArgs', () => {
  it('a plain start never exits with the screen', () => {
    expect(parseServerArgs([], {})).toEqual({
      dev: false,
      playground: false,
      port: 3000,
      exitWithScreen: false,
      parentPid: undefined,
      logFile: undefined,
    });
    expect(parseServerArgs(['--dev'], { PORT: '3100' })).toMatchObject({ dev: true, port: 3100, exitWithScreen: false });
  });

  it('reads what the Godot screen passes', () => {
    expect(parseServerArgs(['--exit-with-screen', '--port=3005', '--parent-pid=4242', '--log-file=C:/x/server.log'], { PORT: '1' })).toEqual({
      dev: false,
      playground: false,
      port: 3005,
      exitWithScreen: true,
      parentPid: 4242,
      logFile: 'C:/x/server.log',
    });
  });

  it('the playground is for testers: on in dev, or when asked for', () => {
    expect(parseServerArgs(['--dev'], {}).playground).toBe(true);
    expect(parseServerArgs(['--playground'], {}).playground).toBe(true);
    expect(parseServerArgs([], { SB_PLAYGROUND: '1' }).playground).toBe(true);
    expect(parseServerArgs(['--exit-with-screen'], {}).playground).toBe(false);
  });

  it('rejects a port that is not a port', () => {
    expect(() => parseServerArgs(['--port=abc'], {})).toThrow(/Bad port/);
  });
});
