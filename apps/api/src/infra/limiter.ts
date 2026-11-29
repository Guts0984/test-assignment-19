import { randomUUID } from 'node:crypto';
import type { LimitRule } from '@messenger/shared/limits/sliding-window';
import type { Clock } from '@messenger/shared/clock/clock';
import type { Redis } from 'ioredis';
import { apiError } from '../common/api-error';

/** Sliding window in one atomic script, shared by every api copy. */
const TAKE = `
local now, window, max, member = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), ARGV[4]
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZSCORE', KEYS[1], member) or redis.call('ZSCORE', KEYS[1], member .. ':kept') then
  return -1
end
if redis.call('ZCARD', KEYS[1]) >= max then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return math.max(1, tonumber(oldest[2]) + window - now)
end
redis.call('ZADD', KEYS[1], now, member)
redis.call('PEXPIRE', KEYS[1], window)
return 0
`;

/** What happens while Redis is unreachable: `open` lets the request through. */
export type FailurePolicy = 'open' | 'closed';

export interface Attempt {
  readonly key: string;
  readonly rule: LimitRule;
  readonly onFailure: FailurePolicy;
  /** Identifies a repeatable operation; omitted, every call counts. */
  readonly member?: string;
}

export interface Taken {
  /**
   * Gives the slot back, e.g. after a successful login. A call that only reused a slot
   * counted by another one has nothing to give back.
   */
  readonly refund: () => Promise<void>;
  /**
   * Counts the attempt for good, from now on: a twin's refund no longer touches it, and
   * time spent waiting for a lock does not shorten the window.
   */
  readonly confirm: () => Promise<void>;
}

export interface Limiter {
  /** Counts the attempt, or throws RATE_LIMITED with the time to wait. */
  readonly take: (attempt: Attempt) => Promise<Taken>;
}

const unlimited: Taken = {
  refund: () => Promise.resolve(),
  confirm: () => Promise.resolve(),
};

export const createLimiter = (redis: Redis, clock: Clock): Limiter => ({
  take: async ({ key, rule, onFailure, member = randomUUID() }) => {
    const name = `limit:${key}`;
    const now = (await clock.now()).getTime();
    let waitMs: number;
    try {
      waitMs = Number(await redis.eval(TAKE, 1, name, now, rule.windowMs, rule.max, member));
    } catch {
      if (onFailure === 'open') return unlimited;
      throw apiError('SERVICE_UNAVAILABLE', { retryAfterSeconds: 5 });
    }
    if (waitMs > 0) {
      throw apiError('RATE_LIMITED', { retryAfterSeconds: Math.ceil(waitMs / 1000) });
    }
    const owned = waitMs === 0;
    return {
      refund: async () => {
        if (owned) await redis.zrem(name, member).catch(() => undefined);
      },
      confirm: async () => {
        const at = (await clock.now()).getTime();
        await redis
          .multi()
          .zrem(name, member)
          .zadd(name, at, `${member}:kept`)
          .pexpire(name, rule.windowMs)
          .exec()
          .catch(() => undefined);
      },
    };
  },
});
