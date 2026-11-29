import { describe, expect, it } from 'vitest';
import { fateOf, type ChaosSettings } from './chaos';

const settings: ChaosSettings = {
  enabled: true,
  failEvery: 5,
  invalidRate: 0.1,
  delayRate: 0.1,
  delayMs: 10_000,
};

describe('chaos', () => {
  it('fails every fifth request, alternating an error and silence', () => {
    const fates = Array.from({ length: 20 }, (_, i) => fateOf(settings, i + 1, () => 0.9).kind);
    expect(fates.filter((kind) => kind !== 'deliver')).toEqual([
      'error',
      'silence',
      'error',
      'silence',
    ]);
    expect([fates[4], fates[9]]).toEqual(['error', 'silence']);
  });

  it('turns some tokens invalid and delays some replies', () => {
    expect(fateOf(settings, 1, () => 0.05)).toEqual({ kind: 'invalidate' });
    const rolls = [0.5, 0.05];
    expect(fateOf(settings, 1, () => rolls.shift() ?? 0)).toEqual({
      kind: 'deliver',
      delayMs: 10_000,
    });
  });

  it('does nothing when switched off', () => {
    const off = { ...settings, enabled: false };
    expect(fateOf(off, 5, () => 0)).toEqual({ kind: 'deliver', delayMs: 0 });
  });
});
