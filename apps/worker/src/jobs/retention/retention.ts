import type { Deps } from '../../infra/deps';

const DAY_MS = 86_400_000;
/** Rows looked at per pass, always the oldest: no pass scans a whole table. */
const BATCH = 5000;

/**
 * Removes what nothing needs any more: changes a device would be told to reload for
 * anyway, finished jobs, and pushes sent or dropped long ago.
 */
export const pruneOld = async ({ db, env, clock }: Deps): Promise<void> => {
  const now = (await clock.now()).getTime();
  const changes = new Date(now - (env.SYNC_MAX_AGE_DAYS + 1) * DAY_MS);
  const finished = new Date(now - env.RETENTION_DAYS * DAY_MS);
  await db.$transaction(async (tx) => {
    // The same lock that numbers changes, so nobody reads the head meanwhile.
    await tx.$executeRaw`SELECT 1 FROM feed_head WHERE id = 1 FOR UPDATE`;
    const removed = await tx.$queryRaw<{ pos: bigint }[]>`
      DELETE FROM change_events WHERE id IN (
        SELECT id FROM (SELECT id, created_at FROM change_events
          WHERE pos IS NOT NULL ORDER BY pos LIMIT ${BATCH}) oldest
        WHERE created_at < ${changes})
      RETURNING pos`;
    const last = removed.reduce((most, { pos }) => (pos > most ? pos : most), 0n);
    await tx.$executeRaw`UPDATE feed_head SET pruned_pos = greatest(pruned_pos, ${last}) WHERE id = 1`;
  });
  await db.$executeRaw`
    DELETE FROM outbox WHERE id IN (
      SELECT id FROM (SELECT id, status, finished_at FROM outbox ORDER BY id LIMIT ${BATCH}) oldest
      WHERE status = 'done' AND finished_at < ${finished})`;
  await db.$executeRaw`
    DELETE FROM push_batches WHERE id IN (
      SELECT id FROM (SELECT id, status, window_start FROM push_batches
        ORDER BY id LIMIT ${BATCH}) oldest
      WHERE status IN ('sent', 'dropped') AND window_start < ${finished})`;
  await db.$executeRaw`
    DELETE FROM delivery_samples WHERE id IN (
      SELECT id FROM (SELECT id, sampled_at FROM delivery_samples ORDER BY id LIMIT ${BATCH}) oldest
      WHERE sampled_at < ${finished})`;
};
