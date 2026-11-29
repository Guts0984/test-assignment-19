import type { Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import type { Storage } from '@messenger/storage/storage';
import { Global, Module } from '@nestjs/common';
import type { Env } from '../../config/env.schema';
import type { Limiter } from '../../infra/limiter';
import type { Publisher } from '../../infra/publisher';
import { CLOCK, DB, ENV, LIMITER, PUBLISHER, STORAGE } from '../../infra/tokens';
import { DEPS } from './deps';

@Global()
@Module({
  providers: [
    {
      provide: DEPS,
      inject: [DB, CLOCK, ENV, LIMITER, PUBLISHER, STORAGE],
      useFactory: (
        db: Db,
        clock: Clock,
        env: Env,
        limiter: Limiter,
        publisher: Publisher,
        storage: Storage,
      ) => ({ db, clock, env, limiter, publisher, storage }),
    },
  ],
  exports: [DEPS],
})
export class CoreModule {}
