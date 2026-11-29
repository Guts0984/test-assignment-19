import type { Db, Message } from '@messenger/db/client';
import { enqueueJob } from '@messenger/db/outbox';

export interface Target {
  readonly id: bigint;
  readonly mention: boolean;
}

/**
 * The next devices, by session id, that should be pushed about a message: current
 * members who could see it when it was sent, other than the sender, not blocking the
 * sender, not muted at that moment unless mentioned.
 */
export const eligibleDevices = (
  db: Db,
  message: Message,
  after: number,
  limit: number,
): Promise<Target[]> => db.$queryRaw<Target[]>`
  SELECT s.id, (t.user_id IS NOT NULL) AS mention
  FROM memberships m
  JOIN sessions s ON s.user_id = m.user_id AND s.revoked_at IS NULL AND s.push_token IS NOT NULL
  JOIN users u ON u.id = m.user_id AND u.banned_at IS NULL
  LEFT JOIN mentions t ON t.message_id = ${message.id} AND t.user_id = m.user_id
  WHERE m.chat_id = ${message.chatId} AND m.removed_at IS NULL
    AND m.user_id <> ${message.senderId} AND s.id > ${after}
    AND ${message.seq}::bigint > m.history_from_seq AND ${message.seq}::bigint > m.joined_seq
    AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = m.user_id
                    AND b.blocked_id = ${message.senderId} AND b.active)
    AND NOT EXISTS (SELECT 1 FROM hidden_messages h WHERE h.user_id = m.user_id
                    AND h.chat_id = m.chat_id AND h.seq = ${message.seq})
    AND (t.user_id IS NOT NULL OR NOT (
      m.muted_forever OR coalesce(m.muted_until > ${message.createdAt}, false)))
  ORDER BY s.id LIMIT ${limit}`;

/**
 * Adds a message to each device's grouping window, opening windows as needed. Safe to
 * repeat: a message enters one push per device, and one push per window exists.
 */
export const addToWindows = async (
  db: Db,
  message: Message,
  targets: readonly Target[],
  windowMs: number,
  now: Date,
): Promise<void> => {
  const ids = targets.map((target) => target.id);
  const mentions = targets.map((target) => target.mention);
  const at = message.createdAt;
  await db.$transaction(
    async (tx) => {
      // Planning and closing windows of one chat take turns.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(727100, hashint8(${message.chatId}))`;
      await tx.$executeRaw`
        UPDATE push_batches SET status = 'sending'
        WHERE chat_id = ${message.chatId} AND session_id = ANY(${ids}::bigint[])
          AND status = 'open' AND deliver_after <= ${at}`;
      const opened = await tx.$queryRaw<{ id: bigint; deliver_after: Date }[]>`
        INSERT INTO push_batches (session_id, chat_id, window_start, deliver_after)
        SELECT w.session_id, ${message.chatId}, s.start,
               s.start + ${windowMs} * interval '1 millisecond'
        FROM unnest(${ids}::bigint[]) AS w (session_id)
        CROSS JOIN LATERAL (
          -- A window is identified by its start, so an equal start moves on by 1 ms.
          SELECT CASE WHEN EXISTS (
              SELECT 1 FROM push_batches e WHERE e.session_id = w.session_id
                AND e.chat_id = ${message.chatId} AND e.window_start = ${at}::timestamptz)
            THEN (SELECT max(e.window_start) + interval '1 millisecond' FROM push_batches e
                  WHERE e.session_id = w.session_id AND e.chat_id = ${message.chatId})
            ELSE ${at}::timestamptz END AS start) s
        WHERE NOT EXISTS (SELECT 1 FROM push_batches o WHERE o.session_id = w.session_id
                AND o.chat_id = ${message.chatId} AND o.status = 'open')
          AND NOT EXISTS (SELECT 1 FROM push_batch_items i
                WHERE i.session_id = w.session_id AND i.message_id = ${message.id})
        RETURNING id, deliver_after`;
      for (const batch of opened) {
        const payload = { batchId: Number(batch.id) };
        await enqueueJob(tx, 'pushSend', payload, now, batch.deliver_after);
      }
      await tx.$executeRaw`
        INSERT INTO push_batch_items (batch_id, session_id, message_id, mention)
        SELECT b.id, w.session_id, ${message.id}, w.mention
        FROM unnest(${ids}::bigint[], ${mentions}::boolean[]) AS w (session_id, mention)
        JOIN push_batches b ON b.session_id = w.session_id
          AND b.chat_id = ${message.chatId} AND b.status = 'open'
        ON CONFLICT (session_id, message_id) DO NOTHING`;
    },
    { timeout: 30_000, maxWait: 15_000 },
  );
};
