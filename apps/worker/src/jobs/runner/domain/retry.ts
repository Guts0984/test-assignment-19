export interface RetryPolicy {
  readonly maxAttempts: number;
  readonly backoffMs: number;
}

const MAX_BACKOFF_MS = 5 * 60_000;

/** When to try again after failed attempt number `attempt`, or null to give up. */
export const nextAttemptAt = (policy: RetryPolicy, attempt: number, now: Date): Date | null => {
  if (attempt >= policy.maxAttempts) return null;
  const delay = Math.min(policy.backoffMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);
  return new Date(now.getTime() + delay);
};
