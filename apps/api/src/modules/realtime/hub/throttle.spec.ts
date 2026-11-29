import { describe, expect, it } from 'vitest';
import { createThrottle } from './throttle';

describe('throttle', () => {
  it('allows the budget per key and window, and frees it exactly at the end', () => {
    const allow = createThrottle(2, 1000);
    expect([allow('a', 0), allow('a', 1), allow('a', 2)]).toEqual([true, true, false]);
    expect(allow('b', 2)).toBe(true);
    expect(allow('a', 999)).toBe(false);
    expect(allow('a', 1000)).toBe(true);
    expect(allow('a', 120_000)).toBe(true);
  });
});
