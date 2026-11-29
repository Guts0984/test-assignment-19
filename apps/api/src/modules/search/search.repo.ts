import { Prisma } from '@messenger/db/client';
import type { Tx } from '../core/deps';

/** Newest messages of each chat examined before the full-text index is consulted. */
const RECENT_WINDOW = 2000;

export interface Hit {
  readonly id: bigint;
  readonly created_at: Date;
}

export interface Search {
  readonly userId: bigint;
  readonly query: string;
  readonly chatId?: number | undefined;
  readonly after?: { readonly at: Date; readonly id: bigint } | undefined;
  readonly limit: number;
}

const conditions = ({ userId, chatId, after }: Search) => ({
  chats: chatId === undefined ? Prisma.empty : Prisma.sql`AND ms.chat_id = ${chatId}`,
  older: after ? Prisma.sql`AND (r.created_at, r.id) < (${after.at}, ${after.id})` : Prisma.empty,
  visible: Prisma.sql`NOT EXISTS (SELECT 1 FROM hidden_messages h
    WHERE h.user_id = ${userId} AND h.chat_id = r.chat_id AND h.seq = r.seq)`,
});

/**
 * A newest-first walk of the recent messages of each chat. Complete only if the page
 * is full and nothing outside the windows can be newer than its oldest hit.
 */
const recent = async (tx: Tx, search: Search): Promise<Hit[] | null> => {
  const { chats, older, visible } = conditions(search);
  const hits = await tx.$queryRaw<Hit[]>`
    SELECT x.id, x.created_at FROM memberships ms JOIN chats c ON c.id = ms.chat_id
    CROSS JOIN LATERAL (
      SELECT r.id, r.created_at FROM (
        SELECT m.id, m.chat_id, m.seq, m.created_at, m.tsv FROM messages m
        WHERE m.chat_id = ms.chat_id
          AND m.seq > greatest(ms.history_from_seq, c.last_seq - ${RECENT_WINDOW})
        ORDER BY m.seq DESC OFFSET 0) r
      WHERE r.tsv @@ to_tsquery('simple', ${search.query}) AND ${visible} ${older}
      ORDER BY r.seq DESC LIMIT ${search.limit}) x
    WHERE ms.user_id = ${search.userId} AND ms.removed_at IS NULL ${chats}
    ORDER BY x.created_at DESC, x.id DESC LIMIT ${search.limit}`;
  const last = hits.at(-1);
  if (hits.length < search.limit || !last) return null;
  const [boundary] = await tx.$queryRaw<{ at: Date | null }[]>`
    SELECT max(m.created_at) AS at FROM memberships ms JOIN chats c ON c.id = ms.chat_id
    JOIN messages m ON m.chat_id = ms.chat_id AND m.seq = c.last_seq - ${RECENT_WINDOW}
    WHERE ms.user_id = ${search.userId} AND ms.removed_at IS NULL
      AND c.last_seq - ${RECENT_WINDOW} > ms.history_from_seq ${chats}`;
  return !boundary?.at || last.created_at >= boundary.at ? hits : null;
};

/** Every match through the GIN index on (chat, words), then filtered and ordered. */
const everything = (tx: Tx, search: Search): Promise<Hit[]> => {
  const { chats, older, visible } = conditions(search);
  return tx.$queryRaw<Hit[]>`
    WITH hits AS MATERIALIZED (
      SELECT m.id, m.chat_id, m.seq, m.created_at FROM messages m
      WHERE m.chat_id = ANY(ARRAY(
          SELECT ms.chat_id FROM memberships ms
          WHERE ms.user_id = ${search.userId} AND ms.removed_at IS NULL ${chats}))
        AND m.tsv @@ to_tsquery('simple', ${search.query}))
    SELECT r.id, r.created_at FROM hits r
    JOIN memberships ms ON ms.chat_id = r.chat_id AND ms.user_id = ${search.userId}
      AND ms.removed_at IS NULL
    WHERE r.seq > ms.history_from_seq AND ${visible} ${older}
    ORDER BY r.created_at DESC, r.id DESC LIMIT ${search.limit}`;
};

export const searchHits = async (tx: Tx, search: Search): Promise<Hit[]> =>
  (await recent(tx, search)) ?? everything(tx, search);
