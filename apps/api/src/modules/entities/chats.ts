import type { Membership } from '@messenger/db/client';
import type { ChangeOf } from '@messenger/shared/schemas/changes';
import type { Chat, Self } from '@messenger/shared/schemas/entities';
import { peerOf } from '../core/access';
import type { Tx } from '../core/deps';

export const selfEntity = (member: Membership): Self => ({
  chatId: Number(member.chatId),
  rev: Number(member.rev),
  role: member.role as Self['role'],
  mutedForever: member.mutedForever,
  mutedUntil: member.mutedUntil?.toISOString() ?? null,
  historyFromSeq: Number(member.historyFromSeq),
  joinedSeq: Number(member.joinedSeq),
});

/** Chats as the owner of these memberships sees them. */
export const chatEntities = async (tx: Tx, members: readonly Membership[]): Promise<Chat[]> => {
  const viewer = members[0]?.userId;
  if (viewer === undefined) return [];
  const ids = members.map((member) => member.chatId);
  const [chats, pins] = await Promise.all([
    tx.chat.findMany({ where: { id: { in: ids } } }),
    tx.pin.findMany({ where: { chatId: { in: ids } }, orderBy: { seq: 'asc' } }),
  ]);
  const peers = await tx.user.findMany({
    where: { id: { in: chats.flatMap((chat) => peerOf(chat, viewer) ?? []) } },
    select: { id: true, username: true },
  });
  return chats.map((chat) => {
    const peerId = peerOf(chat, viewer);
    const peer = peers.find((user) => user.id === peerId);
    const historyFrom = members.find((m) => m.chatId === chat.id)?.historyFromSeq ?? 0n;
    return {
      id: Number(chat.id),
      rev: Number(chat.rev),
      type: chat.type as Chat['type'],
      title: chat.title,
      peer: peer ? { userId: Number(peer.id), username: peer.username } : null,
      photoFileId: chat.photoFileId === null ? null : Number(chat.photoFileId),
      historyVisible: chat.historyVisible,
      slowModeSeconds: chat.slowModeSeconds,
      memberCount: chat.memberCount,
      lastSeq: Number(chat.lastSeq),
      pinnedSeqs: pins
        .filter((pin) => pin.chatId === chat.id && pin.seq > historyFrom)
        .map((pin) => Number(pin.seq)),
    };
  });
};

/**
 * Unread counts of the user, each computed in one statement together with the seq it
 * covers. `at` must be a feed head read before this call.
 */
export const unreadChanges = async (
  tx: Tx,
  userId: bigint,
  chatIds: readonly bigint[],
  at: number,
): Promise<ChangeOf<'unread'>[]> => {
  if (chatIds.length === 0) return [];
  const rows = await tx.$queryRaw<
    { chat_id: bigint; count: bigint; last_seq: bigint; read_up_to: bigint }[]
  >`SELECT m.chat_id, unread_count(m.chat_id, m.user_id) AS count, c.last_seq, m.read_up_to
    FROM memberships m JOIN chats c ON c.id = m.chat_id
    WHERE m.user_id = ${userId} AND m.removed_at IS NULL
      AND m.chat_id = ANY(${[...chatIds]}::bigint[])`;
  return rows.map((row) => ({
    type: 'unread',
    chatId: Number(row.chat_id),
    count: Number(row.count),
    upToSeq: Number(row.last_seq),
    readUpTo: Number(row.read_up_to),
    at,
  }));
};

/** The newest message of each chat that the user can see. */
export const lastMessageRows = async (tx: Tx, userId: bigint, chatIds: readonly bigint[]) => {
  if (chatIds.length === 0) return [];
  const ids = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT last.id FROM memberships m
    CROSS JOIN LATERAL (
      SELECT x.id FROM messages x
      WHERE x.chat_id = m.chat_id AND x.seq > m.history_from_seq AND NOT EXISTS (
        SELECT 1 FROM hidden_messages h
        WHERE h.user_id = m.user_id AND h.chat_id = x.chat_id AND h.seq = x.seq)
      ORDER BY x.seq DESC LIMIT 1) last
    WHERE m.user_id = ${userId} AND m.chat_id = ANY(${[...chatIds]}::bigint[])`;
  return tx.message.findMany({ where: { id: { in: ids.map((row) => row.id) } } });
};
