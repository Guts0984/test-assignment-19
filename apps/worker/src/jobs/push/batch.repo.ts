import type { Db, PushBatch } from '@messenger/db/client';
import type { PushItem } from './domain/compose';

/**
 * Stops the window accepting messages and claims the right to send: pushes of one device
 * and chat leave one at a time, in the order their windows were opened. Not the order of
 * `windowStart`: a fan-out that runs late opens a window for an older message while a
 * newer one is being sent. A failed push run again by hand is older than one that may be
 * on its way, so it waits for that too. False: another one goes first.
 */
export const closeBatch = (db: Db, batch: PushBatch): Promise<boolean> =>
  db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(727100, hashint8(${batch.chatId}))`;
    const current = await tx.pushBatch.findUniqueOrThrow({ where: { id: batch.id } });
    const { sessionId, chatId, id } = batch;
    const earlier = { id: { lt: id }, status: { in: ['open', 'sending'] } };
    const sending = { id: { not: id }, status: 'sending' };
    const ahead = await tx.pushBatch.count({
      where: {
        sessionId,
        chatId,
        OR: current.status === 'sending' ? [earlier] : [earlier, sending],
      },
    });
    if (ahead > 0) return false;
    await tx.pushBatch.updateMany({
      where: { id, status: { in: ['open', 'failed'] } },
      data: { status: 'sending' },
    });
    return true;
  });

export const lastSentAt = async (db: Db, batch: PushBatch): Promise<Date | null> => {
  const previous = await db.pushBatch.findFirst({
    where: { sessionId: batch.sessionId, chatId: batch.chatId, status: 'sent' },
    orderBy: { sentAt: 'desc' },
  });
  return previous?.sentAt ?? null;
};

/**
 * The messages still worth pushing, judged now: the device and account are live, the
 * recipient is still a member who sees them, has not blocked the sender or muted the
 * chat (mentions excepted), and nothing was deleted.
 */
export const stillEligible = (db: Db, batch: PushBatch, now: Date): Promise<PushItem[]> =>
  db.$queryRaw<PushItem[]>`
    SELECT sender.username AS sender, x.text, i.mention
    FROM push_batch_items i
    -- Fetched by id for each item. Without the fence the planner may start from the
    -- recipients' chats and read their whole history (200 ms instead of 3 ms).
    CROSS JOIN LATERAL (SELECT * FROM messages
      WHERE id = i.message_id AND state <> 'deleted' OFFSET 0) x
    JOIN users sender ON sender.id = x.sender_id
    JOIN sessions s ON s.id = i.session_id AND s.revoked_at IS NULL AND s.push_token IS NOT NULL
    JOIN users u ON u.id = s.user_id AND u.banned_at IS NULL
    JOIN memberships m ON m.chat_id = x.chat_id AND m.user_id = s.user_id
      AND m.removed_at IS NULL AND x.seq > m.history_from_seq AND x.seq > m.joined_seq
    WHERE i.batch_id = ${batch.id}
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = m.user_id
                      AND b.blocked_id = x.sender_id AND b.active)
      AND NOT EXISTS (SELECT 1 FROM hidden_messages h WHERE h.user_id = m.user_id
                      AND h.chat_id = x.chat_id AND h.seq = x.seq)
      AND (i.mention OR NOT (m.muted_forever OR coalesce(m.muted_until > ${now}, false)))
    ORDER BY x.seq`;

export const setBatchStatus = async (
  db: Db,
  id: bigint,
  status: 'sent' | 'dropped' | 'failed',
  sentAt: Date | null = null,
): Promise<void> => {
  await db.pushBatch.updateMany({
    where: { id, status: { not: 'sent' } },
    data: { status, sentAt },
  });
};
