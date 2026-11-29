import type { Db, PushBatch } from '@messenger/db/client';
import type { PushItem } from './domain/compose';

/** Stops the window accepting messages; a failed push may be sent again by hand. */
export const closeBatch = async (db: Db, batch: PushBatch): Promise<void> => {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(727100, hashint8(${batch.chatId}))`;
    await tx.pushBatch.updateMany({
      where: { id: batch.id, status: { in: ['open', 'failed'] } },
      data: { status: 'sending' },
    });
  });
};

/** Pushes of one device and chat leave in order, one at a time. */
export const hasEarlierPending = async (db: Db, batch: PushBatch): Promise<boolean> =>
  (await db.pushBatch.count({
    where: {
      sessionId: batch.sessionId,
      chatId: batch.chatId,
      windowStart: { lt: batch.windowStart },
      status: { in: ['open', 'sending'] },
    },
  })) > 0;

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
    JOIN messages x ON x.id = i.message_id AND x.state <> 'deleted'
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
