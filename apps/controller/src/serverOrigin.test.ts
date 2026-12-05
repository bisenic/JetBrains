import { describe, expect, it } from 'vitest';
import { parseServer } from './serverOrigin';

describe('parseServer', () => {
  it('turns the booth QR url into a ws origin', () => {
    expect(parseServer('http://192.168.1.20:3000')).toEqual({
      http: 'http://192.168.1.20:3000',
      ws: 'ws://192.168.1.20:3000',
    });
    expect(parseServer('http://192.168.1.20:3000/')?.ws).toBe('ws://192.168.1.20:3000');
  });
  it('accepts a bare IP, with or without port', () => {
    expect(parseServer(' 10.0.0.5 ')?.ws).toBe('ws://10.0.0.5:3000');
    expect(parseServer('10.0.0.5:4000')?.ws).toBe('ws://10.0.0.5:4000');
  });
  it('uses wss for https', () => {
    expect(parseServer('https://brawl.example.com')?.ws).toBe('wss://brawl.example.com');
  });
  it('rejects garbage', () => {
    expect(parseServer('')).toBeUndefined();
    expect(parseServer('   ')).toBeUndefined();
    expect(parseServer('ftp://x')).toBeUndefined();
    expect(parseServer('http://')).toBeUndefined();
  });
});
