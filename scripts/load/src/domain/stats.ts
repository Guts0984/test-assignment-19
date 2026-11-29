/** Nearest-rank percentile; 0 for no samples. */
export const percentile = (samples: readonly number[], p: number): number => {
  if (samples.length === 0) return 0;
  const sorted = samples.toSorted((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? 0;
};

export const summary = (samples: readonly number[]) => ({
  count: samples.length,
  p50: Math.round(percentile(samples, 50)),
  p95: Math.round(percentile(samples, 95)),
  p99: Math.round(percentile(samples, 99)),
});
