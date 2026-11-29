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

/**
 * The user's stream after a position: changes of their current chats since they
 * joined, plus changes addressed to them. Each branch stops at `limit`, so one busy
 * chat cannot make the query expensive.
 */
export const feedAfter = (
  tx: Tx,
  userId: bigint,
  after: number,
  head: number,
  limit: number,
): Promise<FeedRow[]> => tx.$queryRaw<FeedRow[]>`
  SELECT * FROM (
    (SELECT e.pos, e.chat_id, e.user_id, e.kind, e.ref, e.created_at
     FROM memberships m
     CROSS JOIN LATERAL (
       SELECT * FROM change_events c
       WHERE c.chat_id = m.chat_id AND c.user_id IS NULL
         AND c.pos > ${after} AND c.pos <= ${head} AND c.created_at >= m.joined_at
       ORDER BY c.pos LIMIT ${limit}) e
     WHERE m.user_id = ${userId} AND m.removed_at IS NULL)
    UNION ALL
    (SELECT pos, chat_id, user_id, kind, ref, created_at FROM change_events
     WHERE user_id = ${userId} AND pos > ${after} AND pos <= ${head}
     ORDER BY pos LIMIT ${limit})
  ) feed ORDER BY pos LIMIT ${limit}`;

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
         SELECT 1 FROM change_events c
         WHERE c.chat_id = m.chat_id AND c.user_id IS NULL
           AND c.pos > ${after} AND c.pos <= ${head} AND c.created_at >= m.joined_at
         LIMIT ${limit}) e
       WHERE m.user_id = ${userId} AND m.removed_at IS NULL)
      UNION ALL
      (SELECT 1 FROM change_events
       WHERE user_id = ${userId} AND pos > ${after} AND pos <= ${head} LIMIT ${limit})
      LIMIT ${limit}
    ) missed`;
  return Number(row?.n ?? 0n);
};
