import {
  connectionField,
  EPOCH_KEY,
  epochValue,
  instanceKey,
  sessionKey,
  userKey,
} from '@messenger/shared/presence/keys';
import type { Redis } from 'ioredis';

export interface Connection {
  readonly socketId: string;
  readonly userId: number;
  readonly sessionId: number;
}

/** Writes many connections at once: four commands for each would fill the event loop. */
const BEAT = `
for i = 2, #ARGV, 3 do
  for k = 0, 1 do
    redis.call('HSET', ARGV[i + k], ARGV[i + 2], '1')
    redis.call('PEXPIRE', ARGV[i + k], ARGV[1])
  end
end
return 0
`;

/** Of the hashes given, the positions of those with a connection on a living copy. */
const ONLINE = `
local alive, found = {}, {}
for i, key in ipairs(ARGV) do
  for _, field in ipairs(redis.call('HKEYS', key)) do
    local instance = string.match(field, '^(.-)|')
    if instance then
      local name = KEYS[1] .. instance
      if alive[name] == nil then alive[name] = redis.call('EXISTS', name) == 1 end
      if alive[name] then
        found[#found + 1] = i - 1
        break
      end
    end
  end
end
return found
`;

const CHUNK = 500;
const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );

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
    await redis.set(instanceKey(instance), '1', 'PX', ttlMs);
    await redis.set(EPOCH_KEY, epochValue(Date.now(), nonce), 'NX');
    for (const part of chunks(connections, CHUNK)) {
      const args = part.flatMap(({ userId, sessionId, socketId }) => [
        userKey(userId),
        sessionKey(sessionId),
        connectionField(instance, socketId),
      ]);
      await redis.eval(BEAT, 0, ttlMs, ...args);
    }
    return redis.get(EPOCH_KEY);
  },
  drop: async ({ userId, sessionId, socketId }) => {
    const field = connectionField(instance, socketId);
    await redis.pipeline().hdel(userKey(userId), field).hdel(sessionKey(sessionId), field).exec();
  },
  onlineUsers: async (userIds) => {
    const online = new Set<number>();
    for (const part of chunks(userIds, CHUNK)) {
      const found = await redis.eval(ONLINE, 1, instanceKey(''), ...part.map(userKey));
      for (const index of found as number[]) {
        const userId = part[index];
        if (userId !== undefined) online.add(userId);
      }
    }
    return online;
  },
});
