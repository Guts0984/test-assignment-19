import { Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { RealtimeSlot } from '../../infra/late-bound';
import { REALTIME_SLOT, REDIS } from '../../infra/tokens';
import { AUTHENTICATOR, type Authenticator } from '../auth/authenticator';
import { DEPS, type Deps } from '../core/deps';
import { RealtimeGateway, RUNTIME_DEPS } from './realtime.gateway';

@Module({
  providers: [
    {
      provide: RUNTIME_DEPS,
      inject: [DEPS, REDIS, REALTIME_SLOT, AUTHENTICATOR],
      useFactory: (deps: Deps, redis: Redis, slot: RealtimeSlot, authenticate: Authenticator) => ({
        deps,
        redis,
        slot,
        authenticate,
      }),
    },
    RealtimeGateway,
  ],
})
export class RealtimeModule {}
