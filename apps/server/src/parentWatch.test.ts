import { describe, expect, it } from 'vitest';
import { processAlive } from './parentWatch';

const fail = (code: string) => () => {
  throw Object.assign(new Error(code), { code });
};

describe('processAlive', () => {
  it('this process is alive', () => {
    expect(processAlive(process.pid)).toBe(true);
  });

  it('ESRCH = gone, EPERM = alive but not ours', () => {
    expect(processAlive(123, fail('ESRCH'))).toBe(false);
    expect(processAlive(123, fail('EPERM'))).toBe(true);
  });
});
