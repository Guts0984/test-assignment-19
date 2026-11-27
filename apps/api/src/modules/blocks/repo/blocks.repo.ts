import { recordChanges } from '@messenger/db/changes';
import type { Db } from '@messenger/db/client';
import type { UserSummary } from '@messenger/shared/schemas/api/users';

export const listBlocked = async (db: Db, userId: bigint): Promise<UserSummary[]> => {
  const rows = await db.$queryRaw<{ id: bigint; username: string }[]>`
    SELECT u.id, u.username FROM blocks b JOIN users u ON u.id = b.blocked_id
    WHERE b.blocker_id = ${userId} AND b.active ORDER BY u.username`;
  return rows.map((row) => ({ id: Number(row.id), username: row.username }));
};

/** Idempotent. Only a real change grows the revision and reaches the change feed. */
export const setBlocked = async (
  db: Db,
  blockerId: bigint,
  blockedId: bigint,
  blocked: boolean,
  now: Date,
): Promise<void> => {
  await db.$transaction(async (tx) => {
    const changed = blocked
      ? await tx.$executeRaw`
          INSERT INTO blocks (blocker_id, blocked_id, active, updated_at)
          VALUES (${blockerId}, ${blockedId}, true, ${now})
          ON CONFLICT (blocker_id, blocked_id)
          DO UPDATE SET active = true, rev = blocks.rev + 1, updated_at = excluded.updated_at
          WHERE NOT blocks.active`
      : await tx.$executeRaw`
          UPDATE blocks SET active = false, rev = rev + 1, updated_at = ${now}
          WHERE blocker_id = ${blockerId} AND blocked_id = ${blockedId} AND active`;
    if (changed > 0) {
      await recordChanges(tx, now, { kind: 'block', userId: blockerId, ref: blockedId });
    }
  });
};
