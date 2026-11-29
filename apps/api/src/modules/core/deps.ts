import type { Db, Prisma } from '@messenger/db/client';
import { retryTransient } from '@messenger/db/retry';
import type { Clock } from '@messenger/shared/clock/clock';
import type { Storage } from '@messenger/storage/storage';
import type { Env } from '../../config/env.schema';
import type { Limiter } from '../../infra/limiter';
import type { Publisher } from '../../infra/publisher';

export const DEPS = Symbol('DEPS');

/** What the chat flows work with. */
export interface Deps {
  readonly db: Db;
  readonly clock: Clock;
  readonly env: Env;
  readonly limiter: Limiter;
  readonly publisher: Publisher;
  readonly storage: Storage;
}

export type Tx = Prisma.TransactionClient;

/** One transaction, repeated if it loses a deadlock. `work` must only touch the database. */
export const transaction = <T>(deps: Deps, work: (tx: Tx) => Promise<T>): Promise<T> =>
  retryTransient(() => deps.db.$transaction(work, { maxWait: 15_000, timeout: 20_000 }));
