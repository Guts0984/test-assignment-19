import type { Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import type { Env } from '../../../config/env.schema';
import type { Limiter } from '../../../infra/limiter';
import type { SessionEvents } from '../../../infra/session-events';
import type { AccessTokens } from '../access-token';

export interface AuthDeps {
  readonly db: Db;
  readonly clock: Clock;
  readonly env: Env;
  readonly limiter: Limiter;
  readonly sessions: SessionEvents;
  readonly tokens: AccessTokens;
}
