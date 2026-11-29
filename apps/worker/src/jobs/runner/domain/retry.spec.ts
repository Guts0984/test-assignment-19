import { describe, expect, it } from 'vitest';
import { nextAttemptAt } from './retry';

const now = new Date(0);
const policy = { maxAttempts: 4, backoffMs: 1000 };

describe('retry policy', () => {
  it('backs off exponentially and gives up after the last attempt', () => {
    expect([1, 2, 3, 4, 9].map((n) => nextAttemptAt(policy, n, now)?.getTime() ?? null)).toEqual([
      1000,
      2000,
      4000,
      null,
      null,
    ]);
  });

  it('caps the delay', () => {
    const patient = { maxAttempts: 100, backoffMs: 1000 };
    expect(nextAttemptAt(patient, 60, now)?.getTime()).toBe(300_000);
  });
});
