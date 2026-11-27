import { Redis } from 'ioredis';

/**
 * A connection for request-path commands: it fails fast while Redis is unreachable
 * instead of queueing, so each caller can apply its own fallback.
 */
export const createRedis = (url: string): Redis => {
  const redis = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    commandTimeout: 500,
    retryStrategy: (attempt) => Math.min(attempt * 100, 1000),
  });
  // Connection errors surface through the failing commands.
  redis.on('error', () => undefined);
  return redis;
};

/** Resolves once the first connection is ready, or after `timeoutMs` without it. */
export const whenReady = (redis: Redis, timeoutMs: number): Promise<void> =>
  new Promise((done) => {
    if (redis.status === 'ready') {
      done();
      return;
    }
    const timer = setTimeout(done, timeoutMs);
    redis.once('ready', () => {
      clearTimeout(timer);
      done();
    });
  });
