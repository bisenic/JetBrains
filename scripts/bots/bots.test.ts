import { describe, expect, it } from 'vitest';
import { angleTo, moveVector, nearestEnemy } from './aim';
import { DEFAULT_OPTIONS, parseArgs } from './args';
import { noisyGlyph } from './glyph';
import { createRng } from './rng';
import { LoadStats } from './stats';

describe('parseArgs', () => {
  it('has defaults', () => {
    expect(parseArgs([])).toEqual(DEFAULT_OPTIONS);
  });
  it('reads flags, `--` and --flag=value', () => {
    const o = parseArgs(['--', '--count', '30', '--url=ws://10.0.0.5:3000/', '--seconds', '60', '--fire-ms', '500']);
    expect(o).toMatchObject({ count: 30, url: 'ws://10.0.0.5:3000', seconds: 60, fireMs: 500 });
  });
  it('rejects bad input', () => {
    expect(() => parseArgs(['--nope', '1'])).toThrow(/unknown/);
    expect(() => parseArgs(['--count', 'x'])).toThrow(/number/);
    expect(() => parseArgs(['--count', '0'])).toThrow(/at least 1/);
    expect(() => parseArgs(['--url', 'http://x'])).toThrow(/ws:\/\//);
    expect(() => parseArgs(['--count'])).toThrow(/needs a value/);
  });
});

describe('noisyGlyph', () => {
  const glyph = { strokes: [[0, 255, 100, 128], [5, 250]] };
  it('keeps stroke and point counts and stays within 0..255', () => {
    const rng = createRng(7);
    for (let i = 0; i < 50; i += 1) {
      const out = noisyGlyph(glyph, rng, 20);
      expect(out.strokes.map((s) => s.length)).toEqual([4, 2]);
      for (const v of out.strokes.flat()) {
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(255);
      }
    }
  });
  it('does not change the input and is repeatable by seed', () => {
    const copy = JSON.stringify(glyph);
    const a = noisyGlyph(glyph, createRng(3));
    expect(JSON.stringify(glyph)).toBe(copy);
    expect(a).toEqual(noisyGlyph(glyph, createRng(3)));
  });
});

describe('aiming', () => {
  const players = [
    { id: 'a', x: 0, z: 0, state: 'alive' },
    { id: 'b', x: 10, z: 0, state: 'alive' },
    { id: 'c', x: 3, z: 4, state: 'alive' },
    { id: 'd', x: 1, z: 0, state: 'dead' },
  ];
  it('picks the nearest living enemy, never itself', () => {
    expect(nearestEnemy(players[0]!, players)?.id).toBe('c');
    expect(nearestEnemy(players[0]!, [players[0]!, players[3]!])).toBeUndefined();
  });
  it('angles follow atan2(z, x)', () => {
    expect(angleTo({ x: 0, z: 0 }, { x: 5, z: 0 })).toBeCloseTo(0);
    expect(angleTo({ x: 0, z: 0 }, { x: 0, z: 5 })).toBeCloseTo(Math.PI / 2);
  });
  it('moves towards a far enemy, away from a close one, within the unit circle', () => {
    const far = moveVector({ x: 0, z: 0 }, { x: 20, z: 0 }, Math.PI);
    expect(far.x).toBeGreaterThan(0);
    const close = moveVector({ x: 0, z: 0 }, { x: 1, z: 0 }, 0);
    expect(close.x).toBeLessThan(0.5);
    expect(Math.hypot(far.x, far.y)).toBeLessThanOrEqual(1.0001);
  });
});

describe('LoadStats', () => {
  it('averages sizes, intervals and draw results, then resets', () => {
    const s = new LoadStats(0);
    s.snapshot(0, 100);
    s.snapshot(50, 300);
    s.snapshot(160, 200);
    s.drawResult(0.9, false);
    s.drawResult(0.3, true);
    const r = s.take(1000, 5, 6);
    expect(r).toMatchObject({ snapshots: 3, snapshotsPerSecond: 3, avgBytes: 200, maxBytes: 300, maxIntervalMs: 110, draws: 2, fizzleShare: 0.5, botsConnected: 5 });
    expect(r.avgIntervalMs).toBe(80);
    expect(r.avgScore).toBeCloseTo(0.6);
    expect(s.take(2000, 0, 6).snapshots).toBe(0);
  });
});
