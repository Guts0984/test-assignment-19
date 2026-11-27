import { JOB_PAYLOADS, type JobPayload, type JobType } from '@messenger/shared/jobs/registry';
import type { Prisma } from '@messenger/db/client';

/** Writes a job in the caller's transaction, together with the change that causes it. */
export const enqueueJob = async <T extends JobType>(
  tx: Prisma.TransactionClient,
  type: T,
  payload: JobPayload<T>,
  now: Date,
  runAt: Date = now,
): Promise<bigint> => {
  const job = await tx.outboxJob.create({
    data: { type, payload: JOB_PAYLOADS[type].parse(payload), createdAt: now, runAt },
    select: { id: true },
  });
  return job.id;
};
