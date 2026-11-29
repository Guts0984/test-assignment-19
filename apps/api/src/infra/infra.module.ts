import { createAppClock } from '@messenger/db/clock';
import { createDb, type Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { createStorage } from '@messenger/storage/storage';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.schema';
import { createLimiter } from './limiter';
import { createRedis, whenReady } from './redis';
import { createRealtimeSlot, type RealtimeSlot } from './late-bound';
import {
  CLOCK,
  DB,
  ENV,
  LIMITER,
  PUBLISHER,
  REALTIME_SLOT,
  REDIS,
  SESSION_EVENTS,
  STORAGE,
} from './tokens';

@Global()
@Module({})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  static register(env: Env): DynamicModule {
    return {
      module: InfraModule,
      providers: [
        { provide: ENV, useValue: env },
        {
          provide: DB,
          useFactory: () => createDb({ url: env.DATABASE_URL, poolSize: env.DB_POOL_SIZE }),
        },
        { provide: CLOCK, useFactory: () => createAppClock(env.DATABASE_URL, env.CLOCK_MODE) },
        {
          provide: REDIS,
          useFactory: async () => {
            const redis = createRedis(env.REDIS_URL);
            await whenReady(redis, 2000);
            return redis;
          },
        },
        {
          provide: LIMITER,
          inject: [REDIS, CLOCK],
          useFactory: (redis: Redis, clock: Clock) => createLimiter(redis, clock),
        },
        { provide: REALTIME_SLOT, useFactory: createRealtimeSlot },
        {
          provide: SESSION_EVENTS,
          inject: [REALTIME_SLOT],
          useFactory: (slot: RealtimeSlot) => slot.sessions,
        },
        {
          provide: PUBLISHER,
          inject: [REALTIME_SLOT],
          useFactory: (slot: RealtimeSlot) => slot.publisher,
        },
        {
          provide: STORAGE,
          useFactory: async () => {
            const storage = createStorage({
              endpoint: env.S3_ENDPOINT,
              region: env.S3_REGION,
              bucket: env.S3_BUCKET,
              accessKey: env.S3_ACCESS_KEY,
              secretKey: env.S3_SECRET_KEY,
            });
            // Storage may still be starting; uploads fail with a coded error until then.
            await storage.ensureBucket().catch(() => undefined);
            return storage;
          },
        },
      ],
      exports: [ENV, DB, CLOCK, REDIS, LIMITER, REALTIME_SLOT, SESSION_EVENTS, PUBLISHER, STORAGE],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
    await this.db.$disconnect();
  }
}
