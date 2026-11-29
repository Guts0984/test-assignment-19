import type { JobList } from '@messenger/shared/schemas/api/operations';
import { apiError } from '../../../common/api-error';
import type { Deps } from '../../core/deps';

/** Jobs that used up their attempts. Payloads are never shown: they can hold secrets. */
export const failedJobs = async ({ db }: Deps): Promise<JobList> => {
  const jobs = await db.outboxJob.findMany({
    where: { status: 'failed' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 200,
  });
  return {
    jobs: jobs.map((job) => ({
      id: Number(job.id),
      type: job.type,
      attempts: job.attempts,
      lastError: job.lastError,
      createdAt: job.createdAt.toISOString(),
    })),
  };
};

/**
 * Gives a failed job a fresh set of attempts. Only a failed job moves, so repeated
 * clicks start it once; the new generation outdates any stale queue entry.
 */
export const retryJob = async ({ db, clock }: Deps, jobId: number): Promise<void> => {
  const retried = await db.outboxJob.updateMany({
    where: { id: jobId, status: 'failed' },
    data: {
      status: 'pending',
      attempts: 0,
      generation: { increment: 1 },
      runAt: await clock.now(),
      enqueuedAt: null,
      claimedBy: null,
      leaseUntil: null,
      lastError: null,
    },
  });
  if (retried.count === 0 && !(await db.outboxJob.findUnique({ where: { id: jobId } }))) {
    throw apiError('NOT_FOUND');
  }
};
