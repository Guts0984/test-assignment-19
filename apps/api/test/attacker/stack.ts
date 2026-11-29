import { createDb, type Db } from '@messenger/db/client';
import { createTestDatabase } from '@messenger/db/testing/database';
import { Redis } from 'ioredis';
import { createClient, type Client, type ClientOptions } from './client';
import { testEnv, type Profile } from './env';
import { freePort, startProcess, type Running, waitForHttp, watchProcesses } from './process';
import { startPushStub, type PushStub } from './push-stub';
import { startWorker, type WorkerHandle } from './worker';

export interface Copy {
  readonly url: string;
  readonly process: () => Running;
  readonly kill: () => Promise<void>;
  readonly start: () => Promise<void>;
}

export interface Clock {
  readonly now: () => Date;
  /** Moves the time seen by every api and worker forward. */
  readonly advance: (ms: number) => Promise<void>;
  /** Freezes time at one instant. */
  readonly freeze: (at: Date) => Promise<void>;
  readonly reset: () => Promise<void>;
}

export interface Stack {
  readonly db: Db;
  readonly redis: Redis;
  readonly env: Record<string, string>;
  readonly copies: readonly Copy[];
  readonly clock: Clock;
  /** A client of copy `n` (default 0). */
  readonly client: (copy?: number, options?: Omit<ClientOptions, 'base'>) => Client;
  readonly flushRedis: () => Promise<void>;
  readonly workers: readonly WorkerHandle[];
  readonly push: PushStub;
  readonly stop: () => Promise<void>;
}

const createClockControl = (db: Db): Clock => {
  let offset = 0;
  let frozen: Date | null = null;
  const write = async () => {
    await db.testClock.update({
      where: { id: 1 },
      data: { offsetMs: offset, frozenAt: frozen },
    });
  };
  return {
    now: () => new Date((frozen ?? new Date()).getTime() + offset),
    advance: async (ms) => {
      offset += ms;
      await write();
    },
    freeze: async (at) => {
      frozen = at;
      offset = 0;
      await write();
    },
    reset: async () => {
      frozen = null;
      offset = 0;
      await write();
    },
  };
};

export interface StackOptions {
  readonly copies?: number;
  /** Worker processes; with any, a private push service is started too. */
  readonly workers?: number;
  readonly profile?: Profile;
  readonly env?: Record<string, string>;
}

/**
 * Real api processes on a private database and real Redis. Nothing is mocked: tests
 * talk to the server over the network.
 */
export const createStack = async (options: StackOptions = {}): Promise<Stack> => {
  const killLeftovers = watchProcesses();
  const base = testEnv(options.profile ?? 'test-load', options.env ?? {});
  const database = await createTestDatabase(base['DATABASE_URL'] ?? '');
  const env = { ...base, DATABASE_URL: database.url, ...options.env };
  const db = createDb({ url: database.url, poolSize: 10 });
  // The harness always reaches the real Redis, even when the copies are given a dead one.
  const redis = new Redis(testEnv('test-load', {})['REDIS_URL'] ?? '');
  await redis.flushall();
  const copies = await Promise.all(
    Array.from({ length: options.copies ?? 2 }, async (_, index): Promise<Copy> => {
      const port = await freePort();
      const url = `http://127.0.0.1:${port}`;
      const launch = async () => {
        const running = startProcess('apps/api', {
          ...env,
          API_PORT: String(port),
          API_INSTANCE_ID: `api${index + 1}`,
        });
        await waitForHttp(`${url}/api/health`, running);
        return running;
      };
      let current = await launch();
      return {
        url,
        process: () => current,
        kill: () => current.kill(),
        start: async () => {
          current = await launch();
        },
      };
    }),
  );
  const stub = options.workers ? await startPushStub(env) : null;
  const workerEnv = {
    ...env,
    ...(stub ? { PUSH_STUB_URL: stub.url } : {}),
    // A private mail sink per stack is not needed: tests filter by address.
  };
  const workers = await Promise.all(
    Array.from({ length: options.workers ?? 0 }, () => startWorker(workerEnv)),
  );
  return {
    db,
    redis,
    env: workerEnv,
    copies,
    workers,
    get push() {
      if (!stub) throw new Error('this stack has no push service');
      return stub;
    },
    clock: createClockControl(db),
    client: (copy = 0, settings = {}) => {
      const target = copies[copy % copies.length];
      if (!target) throw new Error('no api copy');
      return createClient({ ...settings, base: target.url });
    },
    flushRedis: async () => {
      await redis.flushall();
    },
    stop: async () => {
      await Promise.all(workers.map((worker) => worker.kill()));
      await Promise.all(copies.map((copy) => copy.process().stop()));
      await stub?.stop();
      killLeftovers();
      redis.disconnect();
      await db.$disconnect();
      await database.drop();
    },
  };
};
