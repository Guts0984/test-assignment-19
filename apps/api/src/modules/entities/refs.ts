import type { Message as Row } from '@messenger/db/client';
import type { Tx } from '../core/deps';

export interface SeqRef {
  readonly chatId: bigint;
  readonly seq: bigint;
}

/**
 * The messages behind `(chat, seq)` references, leaving out those the viewer deleted
 * for themselves. One array join: an `OR` per pair is far slower for a sync page.
 */
export const messagesByRef = async (
  tx: Tx,
  refs: readonly SeqRef[],
  viewerId: bigint | null,
): Promise<Row[]> => {
  if (refs.length === 0) return [];
  const ids = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT m.id FROM unnest(
      ${refs.map((ref) => ref.chatId)}::bigint[], ${refs.map((ref) => ref.seq)}::bigint[]
    ) AS wanted (chat_id, seq)
    JOIN messages m ON m.chat_id = wanted.chat_id AND m.seq = wanted.seq
    WHERE NOT EXISTS (
      SELECT 1 FROM hidden_messages h
      WHERE h.user_id = ${viewerId}::bigint AND h.chat_id = m.chat_id AND h.seq = m.seq)`;
  return tx.message.findMany({ where: { id: { in: ids.map((row) => row.id) } } });
};
