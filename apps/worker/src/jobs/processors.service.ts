import { randomUUID } from 'node:crypto';
import { QUEUES } from '@messenger/shared/jobs/registry';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import type { Deps } from '../infra/deps';
import { DEPS } from '../infra/tokens';
import { sweepOrphans } from './file-delete/file-delete';
import { pruneOld } from './retention/retention';
import { handlers } from './handlers';
import { createReconciler } from './outbox-reconciler/reconciler';
import { every } from './every';
import { createRunner } from './runner/runner';

const queueDataSchema = z.object({ id: z.string().regex(/^\d+$/), generation: z.number().int() });
const SWEEP_INTERVAL_MS = 10_000;

/** The BullMQ processors and the two periodic tasks of a worker process. */
@Injectable()
export class ProcessorsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly workers: Worker[] = [];
  private readonly stops: (() => void)[] = [];
  private connection?: Redis;

  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  async onApplicationBootstrap(): Promise<void> {
    const { env } = this.deps;
    await this.deps.storage.ensureBucket().catch(() => undefined);
    const runner = createRunner(this.deps, handlers, randomUUID());
    // Workers block on Redis, so they have a connection of their own.
    const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
    connection.on('error', () => undefined);
    this.connection = connection;
    for (const name of QUEUES) {
      const worker = new Worker(
        name,
        async (job) => {
          const data = queueDataSchema.parse(job.data);
          await runner.run(BigInt(data.id), data.generation);
        },
        {
          connection,
          concurrency: env.WORKER_CONCURRENCY,
          // A job a dead worker had taken returns to the queue as fast as its claim expires.
          lockDuration: env.JOB_LEASE_MS,
          stalledInterval: env.JOB_LEASE_MS,
          maxStalledCount: 1000,
        },
      );
      worker.on('error', () => undefined);
      this.workers.push(worker);
    }
    const reconciler = createReconciler(this.deps);
    this.stops.push(
      every(env.RECONCILE_INTERVAL_MS, async () => {
        // A full batch means more is waiting: carry on without pausing.
        while ((await reconciler.tick()) >= env.RECONCILE_BATCH);
      }),
      every(SWEEP_INTERVAL_MS, () => sweepOrphans(this.deps)),
      every(env.RETENTION_INTERVAL_MS, () => pruneOld(this.deps)),
    );
  }

  async onApplicationShutdown(): Promise<void> {
    for (const stop of this.stops) stop();
    await Promise.all(this.workers.map((worker) => worker.close()));
    this.connection?.disconnect();
    await this.deps.close();
  }
}
