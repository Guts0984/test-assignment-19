import type { ChatList, ChatView } from '@messenger/shared/schemas/api/chats';
import type { Tx } from '../../core/deps';
import { chatEntities, lastMessageRows, selfEntity, unreadChanges } from '../../entities/chats';
import { hydrateMessages } from '../../entities/messages';

/** Chats as the user sees them, in the order of `chatIds`. */
export const chatViews = async (
  tx: Tx,
  userId: bigint,
  chatIds: readonly bigint[],
): Promise<ChatView[]> => {
  const members = await tx.membership.findMany({
    where: { userId, chatId: { in: [...chatIds] }, removedAt: null },
  });
  const historyFrom = new Map(members.map((m) => [m.chatId, m.historyFromSeq]));
  const [chats, unread, messages] = await Promise.all([
    chatEntities(tx, members),
    unreadChanges(tx, userId, chatIds, 0),
    lastMessageRows(tx, userId, chatIds).then((rows) =>
      hydrateMessages(tx, rows, { userId, historyFrom }),
    ),
  ]);
  return chatIds.flatMap((chatId) => {
    const id = Number(chatId);
    const member = members.find((m) => m.chatId === chatId);
    const chat = chats.find((c) => c.id === id);
    const counted = unread.find((u) => u.chatId === id);
    if (!member || !chat || !counted) return [];
    return [
      {
        chat,
        self: selfEntity(member),
        unread: counted.count,
        readUpTo: counted.readUpTo,
        lastMessage: messages.find((m) => m.chatId === id) ?? null,
      },
    ];
  });
};

/** Chats by latest activity, with the unread total over all of them. */
export const listChats = async (
  tx: Tx,
  userId: bigint,
  page: { readonly limit: number; readonly cursor?: string | undefined },
): Promise<ChatList> => {
  const [activityBefore = Number.MAX_SAFE_INTEGER, idBefore = Number.MAX_SAFE_INTEGER] =
    page.cursor?.split('_').map(Number) ?? [];
  const rows = await tx.$queryRaw<{ chat_id: bigint; activity: bigint }[]>`
    SELECT chat_id, activity FROM (
      SELECT m.chat_id,
        floor(extract(epoch FROM coalesce(c.last_message_at, m.joined_at)) * 1000)::bigint AS activity
      FROM memberships m JOIN chats c ON c.id = m.chat_id
      WHERE m.user_id = ${userId} AND m.removed_at IS NULL) mine
    WHERE (activity, chat_id) < (${activityBefore}::bigint, ${idBefore}::bigint)
    ORDER BY activity DESC, chat_id DESC LIMIT ${page.limit + 1}`;
  const shown = rows.slice(0, page.limit);
  const ids = shown.map((row) => row.chat_id);
  const [[total], chats] = await Promise.all([
    tx.$queryRaw<{ total: bigint }[]>`
      SELECT coalesce(sum(unread_count(chat_id, user_id)), 0)::bigint AS total
      FROM memberships WHERE user_id = ${userId} AND removed_at IS NULL`,
    chatViews(tx, userId, ids),
  ]);
  const last = shown.at(-1);
  return {
    chats,
    totalUnread: Number(total?.total ?? 0n),
    nextCursor: rows.length > page.limit && last ? `${last.activity}_${last.chat_id}` : null,
  };
};
