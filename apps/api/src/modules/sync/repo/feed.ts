import { Prisma } from '@messenger/db/client';
import type { Tx } from '../../core/deps';

export interface FeedRow {
  readonly pos: bigint;
  readonly chat_id: bigint | null;
  readonly user_id: bigint | null;
  readonly kind: string;
  readonly ref: bigint | null;
  readonly created_at: Date;
}

/** Numbers committed changes and returns the head of the feed. */
export const sequenceChanges = async (tx: Tx): Promise<number> => {
  const [row] = await tx.$queryRaw<{ head: bigint }[]>`SELECT sequence_changes() AS head`;
  return Number(row?.head ?? 0n);
};

/** The newest change already removed as too old. */
export const prunedUpTo = async (tx: Tx): Promise<number> => {
  const head = await tx.feedHead.findUnique({ where: { id: 1 } });
  return Number(head?.prunedPos ?? 0n);
};

/**
 * A chat's changes in a position range, from a little before the join: a change made
 * just before it can commit after the new member's snapshot, and would be lost. Pages
 * hold current state filtered by history, so nothing earlier is revealed.
 * The row comparisons bind the range to the
 * `(chat_id, pos)` index: with plain `pos` comparisons the generic plan of a prepared
 * statement walked the whole feed once per chat (180 ms instead of 3 ms).
 */
const ofChat = (after: number, head: number) => Prisma.sql`
  c.chat_id = m.chat_id AND c.user_id IS NULL
  AND (c.chat_id, c.pos) > (m.chat_id, ${after}::bigint)
  AND (c.chat_id, c.pos) <= (m.chat_id, ${head}::bigint)
  AND c.created_at >= m.joined_at - interval '1 minute'`;

/** The changes addressed to one user, bound to `(user_id, pos)` for the same reason. */
const ofUser = (userId: bigint, after: number, head: number) => Prisma.sql`
  user_id = ${userId}
  AND (user_id, pos) > (${userId}::bigint, ${after}::bigint)
  AND (user_id, pos) <= (${userId}::bigint, ${head}::bigint)`;

/**
 * The user's stream after a position: changes of their current chats since they
 * joined, plus changes addressed to them. Each branch stops at `limit`, so one busy
 * chat cannot make the query expensive.
 */
export const feedQuery = (userId: bigint, after: number, head: number, limit: number) =>
  Prisma.sql`
  SELECT * FROM (
    (SELECT e.pos, e.chat_id, e.user_id, e.kind, e.ref, e.created_at
     FROM memberships m
     CROSS JOIN LATERAL (
       SELECT * FROM change_events c WHERE ${ofChat(after, head)}
       ORDER BY c.chat_id, c.pos LIMIT ${limit}) e
     WHERE m.user_id = ${userId} AND m.removed_at IS NULL)
    UNION ALL
    (SELECT pos, chat_id, user_id, kind, ref, created_at FROM change_events
     WHERE ${ofUser(userId, after, head)}
     ORDER BY user_id, pos LIMIT ${limit})
  ) feed ORDER BY pos LIMIT ${limit}`;

export const feedAfter = (
  tx: Tx,
  userId: bigint,
  after: number,
  head: number,
  limit: number,
): Promise<FeedRow[]> => tx.$queryRaw<FeedRow[]>(feedQuery(userId, after, head, limit));

/** The number of missed changes, counted up to `limit`. */
export const countAfter = async (
  tx: Tx,
  userId: bigint,
  after: number,
  head: number,
  limit: number,
): Promise<number> => {
  const [row] = await tx.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM (
      (SELECT 1 FROM memberships m
       CROSS JOIN LATERAL (
         SELECT 1 FROM change_events c WHERE ${ofChat(after, head)}
         LIMIT ${limit}) e
       WHERE m.user_id = ${userId} AND m.removed_at IS NULL)
      UNION ALL
      (SELECT 1 FROM change_events
       WHERE ${ofUser(userId, after, head)} LIMIT ${limit})
      LIMIT ${limit}
    ) missed`;
  return Number(row?.n ?? 0n);
};
