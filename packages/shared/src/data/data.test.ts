import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CHARACTER_IDS, ITEM_IDS, MODE_IDS, PICKUP_IDS, SHAPE_IDS } from '../protocol';
import { loadGameData } from '../node';
import { DataError, parseEvent } from './parse';
import { DATA_FILES } from './schema';

const DATA_DIR = fileURLToPath(new URL('../../../../data', import.meta.url));
const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A copy of the real data dir with one file changed. */
function broken(file: string, change: (content: string) => string): string {
  const dir = mkdtempSync(join(tmpdir(), 'sb-data-'));
  temps.push(dir);
  for (const name of Object.values(DATA_FILES)) cpSync(join(DATA_DIR, name), join(dir, name));
  writeFileSync(join(dir, file), change(readFileSync(join(dir, file), 'utf8')));
  return dir;
}

function problemsOf(dir: string): string {
  try {
    loadGameData(dir);
  } catch (error) {
    expect(error).toBeInstanceOf(DataError);
    return (error as DataError).message;
  }
  throw new Error('expected loadGameData to throw');
}

describe('the real data/ directory', () => {
  const data = loadGameData(DATA_DIR);

  it('has every character, attack, mode and pickup', () => {
    expect(Object.keys(data.characters).sort()).toEqual([...CHARACTER_IDS].sort());
    expect(Object.keys(data.attacks).sort()).toEqual([...SHAPE_IDS].sort());
    expect(Object.keys(data.modes).sort()).toEqual([...MODE_IDS].sort());
    expect(Object.keys(data.pickups.items).sort()).toEqual([...PICKUP_IDS].sort());
    expect(Object.keys(data.items.items).sort()).toEqual([...ITEM_IDS].sort());
  });

  it('gives every character a base and a boost attack of its own', () => {
    for (const character of Object.values(data.characters)) {
      expect(data.attacks[character.base]).toMatchObject({ character: character.id, slot: 'base' });
      expect(data.attacks[character.boost]).toMatchObject({ character: character.id, slot: 'boost' });
    }
  });

  it('matches GAME_DESIGN §6 on the headline numbers', () => {
    expect(data.characters.ferris).toMatchObject({ hp: 150, speed: 0.8, maxLoaded: 2 });
    expect(data.attacks.lambda).toMatchObject({ kind: 'stack', charges: 3, tier: 2, dmg: { min: 12, max: 20 } });
    expect(data.attacks.braces).toMatchObject({ kind: 'burst', charges: 6, intervalMs: 150 });
    expect(data.attacks.dollar).toMatchObject({ kind: 'burst', charges: 10, intervalMs: 120 });
    expect(data.attacks.ushr.effect).toEqual({ id: 'knockback', params: { distanceM: 2.5, wallStunMs: 500 } });
    expect(data.event.roundSeconds).toBeLessThanOrEqual(120);
    expect(data.event.scoring.difficulties.normal).toEqual({ fizzleBelow: 40, perfectAt: 95 });
  });

  it('has a tip with Windows and Mac shortcuts for every character and pickup', () => {
    for (const id of CHARACTER_IDS) expect(data.tips.some((t) => t.kind === 'character' && t.ref === id)).toBe(true);
    for (const id of PICKUP_IDS) expect(data.tips.some((t) => t.kind === 'pickup' && t.ref === id)).toBe(true);
  });
});

describe('bad data fails loudly', () => {
  it('names the file when JSON is broken', () => {
    expect(problemsOf(broken('attacks.json', (s) => s.slice(0, -5)))).toMatch(/attacks\.json: not valid JSON/);
  });

  it('names the file when it is missing', () => {
    const dir = broken('tips.json', (s) => s);
    rmSync(join(dir, 'tips.json'));
    expect(problemsOf(dir)).toMatch(/tips\.json: cannot read/);
  });

  it('names the field when a value has the wrong type', () => {
    const message = problemsOf(broken('characters.json', (s) => s.replace('"hp": 100', '"hp": "lots"')));
    expect(message).toMatch(/characters\.json: 0\.hp: /);
  });

  it('rejects a misspelled key instead of ignoring it', () => {
    const message = problemsOf(broken('event.json', (s) => s.replace('"holdMs"', '"holdMS"')));
    expect(message).toMatch(/event\.json: fire/);
  });

  it('rejects an unknown id and a missing row', () => {
    const message = problemsOf(broken('characters.json', (s) => s.replace('"id": "idea"', '"id": "rider"')));
    expect(message).toMatch(/characters\.json: 7\.id/);
  });

  it('reports a duplicate and the row it replaced', () => {
    const message = problemsOf(broken('modes.json', (s) => s.replace('"id": "bug_swarm"', '"id": "deathmatch"')));
    expect(message).toMatch(/modes\.json: "deathmatch" is defined twice/);
    expect(message).toMatch(/modes\.json: "bug_swarm" is missing/);
  });

  it('catches a character pointing at another character\'s attack', () => {
    const message = problemsOf(broken('characters.json', (s) => s.replace('"base": "lambda"', '"base": "tilde"')));
    expect(message).toMatch(/kodee\.base is "tilde"/);
  });

  it('catches inverted damage and a missing tip, and lists all problems at once', () => {
    const dir = broken('attacks.json', (s) => s.replace('"dmg": { "min": 12, "max": 20 }', '"dmg": { "min": 30, "max": 20 }'));
    expect(problemsOf(dir)).toMatch(/attacks\.json: 0\.dmg: dmg\.min must be <= dmg\.max/);

    const noTip = broken('tips.json', (s) => s.replace('"ref": "debugger"', '"ref": "ctrl_z"'));
    expect(problemsOf(noTip)).toMatch(/tips\.json: no tip for pickup "debugger"/);
  });
});

describe('attack geometry', () => {
  it('is the only place an attack keeps its reach: no loose range, radius or speed, and none in effect params', () => {
    const data = loadGameData(DATA_DIR);
    const shapeKeys = /range|radius|speed|pellets|spread|cone|length|thickness|seek|turnRate/i;
    for (const attack of Object.values(data.attacks)) {
      expect(Object.keys(attack).filter((key) => shapeKeys.test(key))).toEqual([]);
      expect(Object.keys(attack.effect.params).filter((key) => shapeKeys.test(key) && key !== 'teamRadiusM')).toEqual([]);
    }
  });

  it('rejects a fan without a spread, an unknown type and a misspelled field', () => {
    const fan = broken('attacks.json', (s) => s.replace(/"pellets": (\d+), "spreadDeg": \d+/, '"pellets": $1'));
    expect(problemsOf(fan)).toMatch(/attacks\.json: \d+\.geometry: pellets > 1 and spreadDeg go together/);
    const type = broken('attacks.json', (s) => s.replace('"type": "cone"', '"type": "laser"'));
    expect(problemsOf(type)).toMatch(/attacks\.json: \d+\.geometry/);
    const key = broken('attacks.json', (s) => s.replace('"returnSpeedMps"', '"returnSpeed"'));
    expect(problemsOf(key)).toMatch(/attacks\.json: 0\.geometry/);
  });
});

describe('parseEvent', () => {
  it('validates event.json on its own (admin saves)', () => {
    const raw = JSON.parse(readFileSync(join(DATA_DIR, 'event.json'), 'utf8')) as Record<string, unknown>;
    expect(parseEvent(raw).eventName).toBe('Syntax Brawl');
    expect(() => parseEvent({ ...raw, roundSeconds: 600 })).toThrow(/event\.json: roundSeconds/);
    expect(() => parseEvent({ ...raw, adminPin: 'abcd' })).toThrow(/adminPin/);
  });
});
