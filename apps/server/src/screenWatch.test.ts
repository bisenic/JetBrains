import { describe, expect, it } from 'vitest';
import { ScreenWatch } from './screenWatch';

function rig(goneMs = 10_000) {
  const state = { now: 0, screens: 0, gone: 0 };
  const watch = new ScreenWatch({ screens: () => state.screens, goneMs, onGone: () => (state.gone += 1), now: () => state.now });
  const advance = (ms: number): void => {
    for (let t = 0; t < ms; t += 500) {
      state.now += 500;
      watch.check();
    }
  };
  return { state, advance };
}

describe('ScreenWatch (--exit-with-screen)', () => {
  it('stops the server when no screen ever connects', () => {
    const { state, advance } = rig();
    advance(9_500);
    expect(state.gone).toBe(0);
    advance(500);
    expect(state.gone).toBe(1);
  });

  it('keeps running while a screen is connected, however long', () => {
    const { state, advance } = rig();
    state.screens = 1;
    advance(120_000);
    expect(state.gone).toBe(0);
  });

  it('stops ~10 s after the last screen went away, and only once', () => {
    const { state, advance } = rig();
    state.screens = 1;
    advance(30_000);
    state.screens = 0; // the game crashed or was killed
    advance(9_500);
    expect(state.gone).toBe(0);
    advance(500);
    expect(state.gone).toBe(1);
    advance(60_000);
    expect(state.gone).toBe(1);
  });

  it('a screen that reconnects in time (restart of the game) resets the countdown', () => {
    const { state, advance } = rig();
    state.screens = 1;
    advance(5_000);
    state.screens = 0;
    advance(8_000);
    state.screens = 1;
    advance(1_000);
    state.screens = 0;
    advance(9_500);
    expect(state.gone).toBe(0);
  });
});
