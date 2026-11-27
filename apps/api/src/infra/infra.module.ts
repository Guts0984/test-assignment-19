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
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.schema';
import { createLimiter } from './limiter';
import { createRedis, whenReady } from './redis';
import type { SessionEvents } from './session-events';
import { CLOCK, DB, ENV, LIMITER, REDIS, SESSION_EVENTS } from './tokens';

const noSessionEvents: SessionEvents = { revoked: () => Promise.resolve() };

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
        {
          provide: CLOCK,
          inject: [DB],
          useFactory: (db: Db) => createAppClock(db, env.CLOCK_MODE),
        },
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
        { provide: SESSION_EVENTS, useValue: noSessionEvents },
      ],
      exports: [ENV, DB, CLOCK, REDIS, LIMITER, SESSION_EVENTS],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
    await this.db.$disconnect();
  }
}
