import {
  EPOCH_KEY,
  epochAgeMs,
  instanceKey,
  instanceOf,
  isOnline,
  sessionKey,
} from '@messenger/shared/presence/keys';
import type { Deps } from '../infra/deps';

/**
 * True while presence cannot be trusted because Redis recently lost its data: pushing
 * now could reach devices that are connected.
 */
export const presenceRebuilding = async ({ redis, env }: Deps): Promise<boolean> =>
  epochAgeMs(await redis.get(EPOCH_KEY), Date.now()) < env.PRESENCE_GRACE_MS;

/** Of these devices, those with an open connection on a living api copy. */
export const onlineSessions = async (
  { redis }: Deps,
  sessionIds: readonly bigint[],
): Promise<ReadonlySet<bigint>> => {
  if (sessionIds.length === 0) return new Set();
  const pipeline = redis.pipeline();
  for (const id of sessionIds) pipeline.hkeys(sessionKey(Number(id)));
  const results = (await pipeline.exec()) ?? [];
  const fields = results.map(([error, value]) => {
    if (error) throw error;
    return value as string[];
  });
  const instances = [...new Set(fields.flat().map(instanceOf))];
  const living = instances.length > 0 ? await redis.mget(instances.map(instanceKey)) : [];
  const alive = new Set(instances.filter((_, i) => living[i] !== null));
  return new Set(sessionIds.filter((_, i) => isOnline(fields[i] ?? [], alive)));
};
