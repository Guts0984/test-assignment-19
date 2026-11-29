import type { Pool } from 'pg';

/**
 * An hour of other people's activity, written as the API writes it (rows and change
 * events in one transaction): half new messages, half edits of them.
 */
export const addActivity = async (db: Pool, chatId: number, changes: number): Promise<void> => {
  const messages = Math.ceil(changes / 2);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const chat = await client.query<{ last_seq: string; author: string }>(
      `UPDATE chats SET last_seq = last_seq + $2, last_message_at = now() WHERE id = $1
       RETURNING last_seq, (SELECT user_id FROM memberships
         WHERE chat_id = $1 AND removed_at IS NULL ORDER BY user_id DESC LIMIT 1) AS author`,
      [chatId, messages],
    );
    const row = chat.rows[0];
    if (!row) throw new Error('the chat to fill does not exist');
    const from = Number(row.last_seq) - messages;
    await client.query(
      `INSERT INTO messages (chat_id, seq, sender_id, client_msg_id, text, created_at)
       SELECT $1, $2::bigint + n, $3, gen_random_uuid(), 'perf ' || n, now()
       FROM generate_series(1, $4::int) n`,
      [chatId, from, row.author, messages],
    );
    const record = `INSERT INTO change_events (chat_id, kind, ref, created_at)
      SELECT $1, 'message', $2::bigint + n, now() FROM generate_series(1, $3::int) n`;
    await client.query(record, [chatId, from, messages]);
    const edits = changes - messages;
    await client.query(
      `UPDATE messages SET text = 'perf edited ' || seq, state = 'edited', version = 2, rev = 2
       WHERE chat_id = $1 AND seq > $2 AND seq <= $3`,
      [chatId, from, from + edits],
    );
    await client.query(record, [chatId, from, edits]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};
