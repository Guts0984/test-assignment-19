import type { Db } from '@messenger/db/client';
import type { JobType } from '@messenger/shared/jobs/registry';

export interface Claimed {
  readonly id: bigint;
  readonly type: JobType;
  readonly payload: unknown;
  readonly attempts: number;
}

/**
 * A claim is a lease in Postgres: at most one worker runs a job at a time, and a dead
 * worker's job becomes claimable when the lease runs out (real time, not the app clock).
 */
export const claim = async (
  db: Db,
  job: { id: bigint; generation: number; owner: string; leaseMs: number; now: Date },
): Promise<Claimed | null> => {
  const [row] = await db.$queryRaw<Claimed[]>`
    UPDATE outbox SET claimed_by = ${job.owner}, attempts = attempts + 1,
      lease_until = now() + ${job.leaseMs} * interval '1 millisecond'
    WHERE id = ${job.id} AND generation = ${job.generation} AND status = 'pending'
      AND run_at <= ${job.now} AND (lease_until IS NULL OR lease_until < now())
    RETURNING id, type, payload, attempts`;
  return row ?? null;
};

export const renew = async (
  db: Db,
  id: bigint,
  owner: string,
  leaseMs: number,
  checkpoint?: object,
): Promise<void> => {
  const payload = checkpoint ? JSON.stringify(checkpoint) : null;
  const renewed = await db.$executeRaw`
    UPDATE outbox SET lease_until = now() + ${leaseMs} * interval '1 millisecond',
      payload = coalesce(${payload}::jsonb, payload)
    WHERE id = ${id} AND claimed_by = ${owner} AND status = 'pending'`;
  if (renewed === 0) throw new Error('the claim on this job was lost');
};

const released = { claimedBy: null, leaseUntil: null, enqueuedAt: null };

export const finish = async (db: Db, id: bigint, owner: string, now: Date): Promise<void> => {
  await db.outboxJob.updateMany({
    where: { id, claimedBy: owner, status: 'pending' },
    data: { ...released, status: 'done', finishedAt: now, lastError: null },
  });
};

export const postpone = async (db: Db, id: bigint, owner: string, runAt: Date): Promise<void> => {
  await db.outboxJob.updateMany({
    where: { id, claimedBy: owner, status: 'pending' },
    data: { ...released, runAt, attempts: { decrement: 1 } },
  });
};

export const retryOrFail = async (
  db: Db,
  id: bigint,
  owner: string,
  retryAt: Date | null,
  error: string,
): Promise<void> => {
  await db.outboxJob.updateMany({
    where: { id, claimedBy: owner, status: 'pending' },
    data: {
      ...released,
      lastError: error,
      ...(retryAt ? { runAt: retryAt } : { status: 'failed' }),
    },
  });
};
