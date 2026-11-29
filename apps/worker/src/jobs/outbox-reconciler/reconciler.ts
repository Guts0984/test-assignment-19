import { JOB_QUEUES, type JobType, type QueueName } from '@messenger/shared/jobs/registry';
import type { Deps } from '../../infra/deps';

const EPOCH_KEY = 'worker:epoch';

interface Due {
  readonly id: bigint;
  readonly type: JobType;
  readonly generation: number;
  readonly attempts: number;
}

/**
 * Puts every due outbox job on its queue: new ones, ones whose worker died, and ones
 * Redis forgot. Queue entries are disposable; the table decides what still has to run.
 */
export const createReconciler = (deps: Deps) => {
  const { db, redis, queues, env } = deps;
  let epoch: string | null = null;

  /** After Redis lost its data, everything pending must be queued again at once. */
  const noticeDataLoss = async (): Promise<void> => {
    await redis.set(EPOCH_KEY, String(Date.now() + Math.random()), 'NX');
    const current = await redis.get(EPOCH_KEY);
    if (current !== epoch) {
      await db.outboxJob.updateMany({ where: { status: 'pending' }, data: { enqueuedAt: null } });
      epoch = current;
    }
  };

  const dispatch = async (now: Date): Promise<number> =>
    db.$transaction(async (tx) => {
      // Other workers skip the rows being dispatched here.
      const due = await tx.$queryRaw<Due[]>`
        SELECT id, type, generation, attempts FROM outbox
        WHERE status = 'pending' AND run_at <= ${now} AND (
          (enqueued_at IS NULL AND lease_until IS NULL)
          OR lease_until < now()
          OR (lease_until IS NULL
              AND enqueued_at < now() - ${env.JOB_LEASE_MS} * interval '1 millisecond'))
        ORDER BY run_at, id LIMIT ${env.RECONCILE_BATCH}
        FOR UPDATE SKIP LOCKED`;
      const byQueue = new Map<QueueName, Due[]>();
      for (const job of due) {
        const queue = JOB_QUEUES[job.type];
        byQueue.set(queue, [...(byQueue.get(queue) ?? []), job]);
      }
      for (const [name, jobs] of byQueue) {
        await queues[name].addBulk(
          jobs.map((job) => ({
            name: job.type,
            data: { id: String(job.id), generation: job.generation },
            // One queue entry per job and attempt: never queued twice.
            opts: {
              jobId: `job-${job.id}-${job.generation}-${job.attempts}`,
              removeOnComplete: true,
              removeOnFail: true,
            },
          })),
        );
      }
      if (due.length > 0) {
        await tx.$executeRaw`UPDATE outbox SET enqueued_at = now()
          WHERE id = ANY(${due.map((job) => job.id)}::bigint[])`;
      }
      return due.length;
    });

  return {
    /** One pass; returns how many jobs were dispatched. */
    tick: async (): Promise<number> => {
      await noticeDataLoss();
      return dispatch(await deps.clock.now());
    },
  };
};
