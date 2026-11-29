import { describe, expect, it } from 'vitest';
import { judge, table, verdict } from './budget';

const samples = (...values: number[]) => ({
  name: 'x',
  samples: values,
  percentile: 'p95' as const,
  limitMs: 100,
});

describe('performance budget', () => {
  it('passes below the limit and fails at it', () => {
    expect(judge(samples(10, 99)).passed).toBe(true);
    expect(judge(samples(10, 100)).passed).toBe(false);
  });

  it('judges the named percentile, not the middle', () => {
    const mostlyFast = [...Array<number>(90).fill(1), ...Array<number>(10).fill(500)];
    expect(judge(samples(...mostlyFast)).passed).toBe(false);
  });

  it('never passes without samples', () => {
    expect(judge(samples()).passed).toBe(false);
    expect(judge({ ...samples(), limitMs: null }).passed).toBe(false);
  });

  it('overlooks a slow time only when asked, and never a missing one', () => {
    const slow = [judge(samples(500))];
    expect([verdict(slow, false), verdict(slow, true)]).toEqual([false, true]);
    expect(verdict([judge(samples())], true)).toBe(false);
  });

  it('prints one line per measurement', () => {
    expect(table([judge(samples(1))])).toContain('| x | 1 | 1 | 1 | 1 | p95 < 100 ms | pass |');
  });
});
