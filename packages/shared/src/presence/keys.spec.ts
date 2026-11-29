import { describe, expect, it } from 'vitest';
import { connectionField, epochAgeMs, epochValue, instanceOf, isOnline } from './keys';

describe('presence', () => {
  it('counts only connections of living api copies', () => {
    const fields = [connectionField('api1', 's|1'), connectionField('api2', 's2')];
    expect(instanceOf(fields[0] ?? '')).toBe('api1');
    expect(isOnline(fields, new Set(['api2']))).toBe(true);
    expect(isOnline(fields, new Set(['api3']))).toBe(false);
    expect(isOnline([], new Set(['api1']))).toBe(false);
  });

  it('treats a missing epoch as freshly lost data', () => {
    expect(epochAgeMs(null, 10_000)).toBe(0);
    expect(epochAgeMs(epochValue(4_000, 'x'), 10_000)).toBe(6_000);
  });
});
