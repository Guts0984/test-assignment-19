import {
  connectionField,
  EPOCH_KEY,
  epochValue,
  instanceKey,
  instanceOf,
  isOnline,
  sessionKey,
  userKey,
} from '@messenger/shared/presence/keys';
import type { Redis } from 'ioredis';

export interface Connection {
  readonly socketId: string;
  readonly userId: number;
  readonly sessionId: number;
}

export interface PresenceStore {
  /** Writes this copy's heartbeat and connections. Returns the current data epoch. */
  readonly beat: (connections: readonly Connection[], nonce: string) => Promise<string | null>;
  readonly drop: (connection: Connection) => Promise<void>;
  readonly onlineUsers: (userIds: readonly number[]) => Promise<ReadonlySet<number>>;
}

export const createPresenceStore = (
  redis: Redis,
  instance: string,
  ttlMs: number,
): PresenceStore => ({
  beat: async (connections, nonce) => {
    const pipeline = redis.pipeline();
    pipeline.set(instanceKey(instance), '1', 'PX', ttlMs);
    pipeline.set(EPOCH_KEY, epochValue(Date.now(), nonce), 'NX');
    for (const { userId, sessionId, socketId } of connections) {
      const field = connectionField(instance, socketId);
      for (const key of [userKey(userId), sessionKey(sessionId)]) {
        pipeline.hset(key, field, '1').pexpire(key, ttlMs);
      }
    }
    pipeline.get(EPOCH_KEY);
    const results = await pipeline.exec();
    const epoch = results?.at(-1)?.[1];
    return typeof epoch === 'string' ? epoch : null;
  },
  drop: async ({ userId, sessionId, socketId }) => {
    const field = connectionField(instance, socketId);
    await redis.pipeline().hdel(userKey(userId), field).hdel(sessionKey(sessionId), field).exec();
  },
  onlineUsers: async (userIds) => {
    if (userIds.length === 0) return new Set();
    const pipeline = redis.pipeline();
    for (const userId of userIds) pipeline.hkeys(userKey(userId));
    const results = (await pipeline.exec()) ?? [];
    const fields = results.map(([, value]) => (Array.isArray(value) ? (value as string[]) : []));
    const instances = [...new Set(fields.flat().map(instanceOf))];
    const living = instances.length ? await redis.mget(instances.map(instanceKey)) : [];
    const alive = new Set(instances.filter((_, i) => living[i] !== null));
    return new Set(userIds.filter((_, i) => isOnline(fields[i] ?? [], alive)));
  },
});
