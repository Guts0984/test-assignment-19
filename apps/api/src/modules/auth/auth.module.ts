import type { Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import { Global, Module } from '@nestjs/common';
import type { Env } from '../../config/env.schema';
import type { Limiter } from '../../infra/limiter';
import type { SessionEvents } from '../../infra/session-events';
import { CLOCK, DB, ENV, LIMITER, SESSION_EVENTS } from '../../infra/tokens';
import { createAccessTokens, type AccessTokens } from './access-token';
import { AUTH_DEPS, AuthController } from './auth.controller';
import { AUTHENTICATOR, createAuthenticator } from './authenticator';

const ACCESS_TOKENS = Symbol('ACCESS_TOKENS');

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: ACCESS_TOKENS,
      inject: [ENV],
      useFactory: (env: Env) =>
        createAccessTokens(env.JWT_ACCESS_SECRET, env.ACCESS_TOKEN_TTL_SECONDS),
    },
    {
      provide: AUTHENTICATOR,
      inject: [DB, CLOCK, ACCESS_TOKENS],
      useFactory: createAuthenticator,
    },
    {
      provide: AUTH_DEPS,
      inject: [DB, CLOCK, ENV, LIMITER, SESSION_EVENTS, ACCESS_TOKENS],
      useFactory: (
        db: Db,
        clock: Clock,
        env: Env,
        limiter: Limiter,
        sessions: SessionEvents,
        tokens: AccessTokens,
      ) => ({ db, clock, env, limiter, sessions, tokens }),
    },
  ],
  exports: [AUTHENTICATOR],
})
export class AuthModule {}
