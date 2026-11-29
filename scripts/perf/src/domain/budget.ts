import { summary } from '@messenger/load/domain/stats';

export interface Measured {
  readonly name: string;
  /** Milliseconds. */
  readonly samples: readonly number[];
  readonly percentile: 'p95' | 'p99';
  /** The measured percentile must stay below this; null is only reported. */
  readonly limitMs: number | null;
}

export interface Row {
  readonly name: string;
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly budget: string;
  readonly passed: boolean;
}

/** A measurement without a single sample never passes. */
export const judge = ({ name, samples, percentile, limitMs }: Measured): Row => {
  const stats = summary(samples);
  const passed = stats.count > 0 && (limitMs === null || stats[percentile] < limitMs);
  const budget = limitMs === null ? '—' : `${percentile} < ${limitMs} ms`;
  return { name, ...stats, budget, passed };
};

export const table = (rows: readonly Row[]): string =>
  [
    '| Measurement | Samples | p50 ms | p95 ms | p99 ms | Budget | Result |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.name} | ${r.count} | ${r.p50} | ${r.p95} | ${r.p99} | ${r.budget} | ${
          r.passed ? 'pass' : 'FAIL'
        } |`,
    ),
  ].join('\n');

/**
 * Whether a run passes. With `reportOnly` a missed time limit is only printed, for
 * machines too small to judge it on; a measurement without samples still fails.
 */
export const verdict = (rows: readonly Row[], reportOnly: boolean): boolean =>
  rows.every((row) => row.passed || (reportOnly && row.count > 0));
