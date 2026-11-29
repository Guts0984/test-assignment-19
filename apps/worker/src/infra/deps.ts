import { createAppClock } from '@messenger/db/clock';
import { createDb, type Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import { QUEUES, type QueueName } from '@messenger/shared/jobs/registry';
import { REALTIME_EVENT, type Realtime } from '@messenger/shared/realtime/messages';
import { createStorage, type Storage } from '@messenger/storage/storage';
import { Emitter } from '@socket.io/redis-emitter';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Env } from '../config/env.schema';
import { createMailer, type Mailer } from './mailer';
import { createPushClient, type PushClient } from './push-client';

export interface Deps {
  readonly env: Env;
  readonly db: Db;
  readonly clock: Clock;
  readonly redis: Redis;
  readonly storage: Storage;
  readonly queues: Readonly<Record<QueueName, Queue>>;
  /** Sends a realtime message to every api copy. Best effort. */
  readonly announce: (message: Realtime) => void;
  readonly push: PushClient;
  readonly mailer: Mailer;
  readonly close: () => Promise<void>;
}

export const createDeps = (env: Env): Deps => {
  const db = createDb({ url: env.DATABASE_URL, poolSize: env.DB_POOL_SIZE });
  // Commands fail while Redis is away, so the outbox stays the record of what is due.
  const redis = new Redis(env.REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
  redis.on('error', () => undefined);
  const queues = Object.fromEntries(
    QUEUES.map((name) => {
      const queue = new Queue(name, { connection: redis });
      queue.on('error', () => undefined);
      return [name, queue];
    }),
  ) as Record<QueueName, Queue>;
  const emitter = new Emitter(redis);
  const storage = createStorage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKey: env.S3_ACCESS_KEY,
    secretKey: env.S3_SECRET_KEY,
  });
  const mailer = createMailer(env);
  return {
    env,
    db,
    clock: createAppClock(env.DATABASE_URL, env.CLOCK_MODE),
    redis,
    storage,
    queues,
    announce: (message) => {
      if (redis.status === 'ready') emitter.serverSideEmit(REALTIME_EVENT, message);
    },
    push: createPushClient(env),
    mailer,
    close: async () => {
      await Promise.all(Object.values(queues).map((queue) => queue.close().catch(() => undefined)));
      redis.disconnect();
      storage.close();
      mailer.close();
      await db.$disconnect();
    },
  };
};
