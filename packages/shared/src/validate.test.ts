import { describe, expect, it } from 'vitest';
import { isPhoneEvent, parsePhone } from './validate';

const glyph = { strokes: [[0, 0, 255, 255]] };

describe('phone payload validation', () => {
  it('knows which events a phone may send', () => {
    expect(isPhoneEvent('join')).toBe(true);
    expect(isPhoneEvent('fireUp')).toBe(true);
    expect(isPhoneEvent('snapshot')).toBe(false);
    expect(isPhoneEvent('toString')).toBe(false);
  });

  it('accepts valid payloads and drops unknown fields', () => {
    expect(parsePhone('join', { name: '  Ada Lovelace the First  ', token: 't', admin: true })).toEqual({
      name: 'Ada Lovelace the',
      token: 't',
    });
    expect(parsePhone('pickCharacter', { id: 'kodee' })).toEqual({ id: 'kodee' });
    expect(parsePhone('vote', { mode: 'bug_swarm' })).toEqual({ mode: 'bug_swarm' });
    expect(parsePhone('draw', { glyph, localScore: 80 })).toEqual({ glyph, localScore: 80 });
    expect(parsePhone('practiceDraw', { glyph })).toEqual({ glyph });
    expect(parsePhone('aim', { angle: 1.5 })).toEqual({ angle: 1.5 });
  });

  it('clamps the joystick to -1..1', () => {
    expect(parsePhone('input', { x: 5, y: -0.25 })).toEqual({ x: 1, y: -0.25 });
  });

  it('treats fireDown / fireUp without a payload as a plain tap', () => {
    expect(parsePhone('fireDown', undefined)).toEqual({});
    expect(parsePhone('fireUp', undefined)).toEqual({});
    expect(parsePhone('fireUp', {})).toEqual({});
    expect(parsePhone('fireUp', { angle: 0.3 })).toEqual({ angle: 0.3 });
  });

  it('rejects malformed payloads', () => {
    expect(parsePhone('join', { name: 42 })).toBeNull();
    expect(parsePhone('join', null)).toBeNull();
    expect(parsePhone('pickCharacter', { id: 'rider' })).toBeNull();
    expect(parsePhone('vote', { mode: 'battle_royale' })).toBeNull();
    expect(parsePhone('input', { x: 'left', y: 0 })).toBeNull();
    expect(parsePhone('input', { x: NaN, y: 0 })).toBeNull();
    expect(parsePhone('aim', { angle: Infinity })).toBeNull();
    expect(parsePhone('draw', { glyph: { strokes: [[1, 2, 3]] }, localScore: 1 })).toBeNull();
    expect(parsePhone('draw', { glyph })).toBeNull();
  });
});
