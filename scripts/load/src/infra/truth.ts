import type { Pool } from 'pg';
import type { ChatFacts } from '../domain/compare';

const num = (value: unknown) => Number(value);

const chats = `
  SELECT m.chat_id, c.last_seq, m.read_up_to, m.history_from_seq,
         unread_count(m.chat_id, m.user_id) AS unread
  FROM memberships m JOIN chats c ON c.id = m.chat_id
  WHERE m.user_id = $1 AND m.removed_at IS NULL ORDER BY m.chat_id`;

const messages = `
  SELECT x.seq, x.sender_id, x.state, x.version, x.text, x.reaction_counts, r.emoji AS mine
  FROM messages x
  LEFT JOIN reactions r ON r.message_id = x.id AND r.user_id = $1
  WHERE x.chat_id = $2 AND x.seq > $3
    AND NOT EXISTS (SELECT 1 FROM hidden_messages h
                    WHERE h.user_id = $1 AND h.chat_id = x.chat_id AND h.seq = x.seq)
  ORDER BY x.seq`;

/** What one user must see, read straight from the tables. */
export const userTruth = async (db: Pool, userId: number): Promise<readonly ChatFacts[]> => {
  const member = await db.query<Record<string, unknown>>(chats, [userId]);
  const facts: ChatFacts[] = [];
  for (const row of member.rows) {
    const found = await db.query<Record<string, unknown>>(messages, [
      userId,
      row['chat_id'],
      row['history_from_seq'],
    ]);
    facts.push({
      chatId: num(row['chat_id']),
      lastSeq: num(row['last_seq']),
      unread: num(row['unread']),
      readUpTo: num(row['read_up_to']),
      messages: found.rows.map((m) => ({
        seq: num(m['seq']),
        senderId: num(m['sender_id']),
        state: String(m['state']),
        version: num(m['version']),
        text: typeof m['text'] === 'string' ? m['text'] : null,
        reactions: Object.entries(m['reaction_counts'] as Record<string, number>).sort(),
        myReaction: typeof m['mine'] === 'string' ? m['mine'] : null,
      })),
    });
  }
  return facts;
};

/** Broken server-side promises in the chats of this run; empty when all hold. */
export const serverProblems = async (
  db: Pool,
  chatIds: readonly number[],
  accepted: readonly string[],
): Promise<readonly string[]> => {
  const gaps = await db.query<{ id: string }>(
    `SELECT c.id FROM chats c
     LEFT JOIN LATERAL (SELECT count(*) n, max(seq) hi, min(seq) lo FROM messages
                        WHERE chat_id = c.id) m ON true
     WHERE c.id = ANY($1) AND (m.n <> c.last_seq OR coalesce(m.hi, 0) <> c.last_seq
                               OR coalesce(m.lo, 1) <> 1)`,
    [chatIds],
  );
  const stored = await db.query<{ n: string; distinct: string }>(
    `SELECT count(*) n, count(DISTINCT client_msg_id) AS distinct FROM messages
     WHERE chat_id = ANY($1) AND client_msg_id = ANY($2::uuid[])`,
    [chatIds, accepted],
  );
  const row = stored.rows[0];
  return [
    ...gaps.rows.map((chat) => `chat ${chat.id} has a gap in its numbers`),
    ...(Number(row?.n) === accepted.length && Number(row?.distinct) === accepted.length
      ? []
      : [`accepted ${accepted.length} messages, stored ${row?.n} (${row?.distinct} distinct)`]),
  ];
};
