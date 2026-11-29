import type { Stack } from './stack';

export interface Activity {
  readonly chatId: number;
  readonly authorId: number;
  /** Feed changes to produce: half new messages, half edits and deletions. */
  readonly changes: number;
}

/**
 * Bulk history written the way the API writes it (rows and change events in one
 * transaction), for volumes that would take too long request by request.
 */
export const fillActivity = async (
  stack: Stack,
  { chatId, authorId, changes }: Activity,
): Promise<void> => {
  const messages = Math.ceil(changes / 2);
  const now = stack.clock.now();
  await stack.db.$transaction(
    async (tx) => {
      const [chat] = await tx.$queryRaw<{ last_seq: bigint }[]>`
        UPDATE chats SET last_seq = last_seq + ${messages}, last_message_at = ${now}
        WHERE id = ${chatId} RETURNING last_seq`;
      const from = Number(chat?.last_seq) - messages;
      await tx.$executeRaw`
        INSERT INTO messages (chat_id, seq, sender_id, client_msg_id, text, created_at)
        SELECT ${chatId}, ${from}::bigint + n, ${authorId}, gen_random_uuid(), 'bulk ' || n, ${now}
        FROM generate_series(1, ${messages}::int) n`;
      await tx.$executeRaw`
        INSERT INTO change_events (chat_id, kind, ref, created_at)
        SELECT ${chatId}, 'message', ${from}::bigint + n, ${now}
        FROM generate_series(1, ${messages}::int) n`;
      const touched = changes - messages;
      await tx.$executeRaw`
        UPDATE messages SET
          text = CASE WHEN seq % 3 = 0 THEN NULL ELSE 'changed ' || seq END,
          state = CASE WHEN seq % 3 = 0 THEN 'deleted' ELSE 'edited' END,
          deleted_at = CASE WHEN seq % 3 = 0 THEN ${now}::timestamptz END,
          version = 2, rev = 2
        WHERE chat_id = ${chatId} AND seq > ${from} AND seq <= ${from + touched}`;
      await tx.$executeRaw`
        INSERT INTO change_events (chat_id, kind, ref, created_at)
        SELECT ${chatId}, 'message', ${from}::bigint + n, ${now}
        FROM generate_series(1, ${touched}::int) n`;
    },
    { timeout: 60_000 },
  );
};
