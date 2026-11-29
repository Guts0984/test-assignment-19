import { parseMentions } from '@messenger/shared/messages/text';
import type { Tx } from '../../core/deps';

/** Current members mentioned by name. Other names are ordinary text. */
export const mentionedMembers = async (
  tx: Tx,
  chatId: bigint,
  text: string | null,
  limit: number,
): Promise<bigint[]> => {
  const names = text === null ? [] : parseMentions(text, limit);
  if (names.length === 0) return [];
  const rows = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT u.id FROM users u JOIN memberships m ON m.user_id = u.id
    WHERE m.chat_id = ${chatId} AND m.removed_at IS NULL
      AND u.username = ANY(${[...names]}::text[])`;
  return rows.map((row) => row.id);
};
