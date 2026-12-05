import { describe, expect, it } from 'vitest';
import { FireGesture, gestureConfig, type GestureCommand } from './fireGesture';

const fire = { aimDeadZonePx: 18, aimDeadZonePct: 0.07, tapMs: 140 };
/** A 390 px tall phone held in landscape: dead zone 27.3 px, exit 16.4 px, flick 49.1 px. */
const config = gestureConfig(fire, 390);
const deg = (commands: GestureCommand[]): number | undefined => {
  const up = commands.find((c) => c.type === 'fireUp');
  return up && up.type === 'fireUp' && up.angle !== undefined ? Math.round((up.angle * 180) / Math.PI) : undefined;
};
const start = (): FireGesture => {
  const g = new FireGesture(config);
  expect(g.down(100, 100, 0)).toEqual([{ type: 'fireDown' }]);
  return g;
};

describe('gestureConfig', () => {
  it('scales the dead zone with the screen and never goes below aimDeadZonePx', () => {
    expect(gestureConfig(fire, 390).deadZonePx).toBeCloseTo(27.3);
    expect(gestureConfig(fire, 800).deadZonePx).toBeCloseTo(56);
    expect(gestureConfig(fire, 200).deadZonePx).toBe(18);
    expect(config.exitPx).toBeLessThan(config.deadZonePx);
    expect(config.flickPx).toBeGreaterThan(config.deadZonePx);
  });
});

describe('FireGesture', () => {
  it('tap: down then up = fireDown, then fireUp without an angle', () => {
    const g = start();
    expect(g.state).toBe('pressed');
    expect(g.up(100, 100, 90)).toEqual([{ type: 'fireUp' }]);
    expect(g.state).toBe('idle');
  });

  it('a slow press without moving is still a tap (the server decides about holds)', () => {
    const g = start();
    expect(g.up(103, 99, 900)).toEqual([{ type: 'fireUp' }]);
  });

  it('a quick tap that slides past the dead zone is still a tap', () => {
    const g = start();
    g.move(112, 110, 30);
    g.move(124, 120, 60); // 31 px: past the 27 px dead zone
    expect(g.state).toBe('aiming');
    expect(g.up(124, 120, 90)).toEqual([{ type: 'fireUp' }]);
  });

  it('drag past the dead zone = aiming; the angle follows the thumb; release fires that way', () => {
    const g = start();
    expect(g.move(120, 100, 50)).toEqual([]); // 20 px: inside
    expect(g.move(140, 100, 100)).toEqual([{ type: 'aim', angle: 0 }]);
    expect(g.state).toBe('aiming');
    expect(g.move(100, 150, 200)).toEqual([{ type: 'aim', angle: Math.PI / 2 }]);
    expect(deg(g.up(100, 150, 300))).toBe(90);
  });

  it('drag up = top of the big screen (-90 deg), left = 180 deg', () => {
    const up = start();
    up.move(100, 40, 200);
    expect(deg(up.up(100, 40, 300))).toBe(-90);
    const left = start();
    left.move(40, 100, 200);
    expect(deg(left.up(40, 100, 300))).toBe(180);
  });

  it('a fast flick counts even when the only sample past the dead zone is the lift itself', () => {
    const g = start();
    g.move(110, 100, 40);
    expect(deg(g.up(160, 100, 80))).toBe(0); // 60 px in 80 ms: past flickPx, so not a sloppy tap
  });

  it('the thumb rolling as it lifts does not bend the shot', () => {
    const g = start();
    g.move(100, 60, 200);
    g.move(100, 50, 260); // straight up, 50 px
    g.move(112, 78, 285); // lift-off roll
    expect(deg(g.up(112, 78, 290))).toBe(-90);
  });

  it('a deliberate change of direction before the release is respected', () => {
    const g = start();
    g.move(100, 50, 200); // up
    g.move(150, 100, 500); // then right, held for a while
    expect(deg(g.up(150, 100, 700))).toBe(0);
  });

  it('dragging back to the centre returns to tap mode, with hysteresis at the edge', () => {
    const g = start();
    g.move(140, 100, 200);
    g.move(122, 100, 300); // 22 px: inside the dead zone but outside exitPx
    expect(g.state).toBe('aiming');
    g.move(110, 100, 400); // 10 px: really back
    expect(g.state).toBe('pressed');
    expect(g.up(110, 100, 600)).toEqual([{ type: 'fireUp' }]);
  });

  it('does not repeat an unchanged angle', () => {
    const g = start();
    expect(g.move(140, 100, 200)).toHaveLength(1);
    expect(g.move(150, 100, 250)).toEqual([]);
  });

  it('tracks the thumb offset for the nub and resets it on release', () => {
    const g = start();
    g.move(130, 80, 100);
    expect([g.dx, g.dy]).toEqual([30, -20]);
    g.up(130, 80, 400);
    expect([g.dx, g.dy]).toEqual([0, 0]);
  });

  it('cancel: silent for STACK, a plain fireUp for BURST; nothing when idle', () => {
    const stack = start();
    expect(stack.cancel(true)).toEqual([]);
    expect(stack.state).toBe('idle');
    const burst = start();
    burst.move(160, 100, 300);
    expect(burst.cancel(false)).toEqual([{ type: 'fireUp' }]);
    expect(burst.cancel(false)).toEqual([]);
  });

  it('ignores a second finger and events without a press', () => {
    const g = new FireGesture(config);
    expect(g.move(1, 1, 0)).toEqual([]);
    expect(g.up(1, 1, 0)).toEqual([]);
    g.down(100, 100, 0);
    expect(g.down(300, 300, 10)).toEqual([]);
  });
});
