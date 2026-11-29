import { recordChanges } from '@messenger/db/changes';
import { showsReaders } from '@messenger/shared/permissions/chat';
import { advanceReadMarker } from '@messenger/shared/unread/unread';
import { apiError } from '../../common/api-error';
import { blocksBetween, peerOf, requireMember, requireMessage } from '../core/access';
import { transaction, type Deps } from '../core/deps';
import { unreadChanges } from '../entities/chats';

/** Moves the marker forward only; a stale or repeated request changes nothing. */
export const markRead = async (deps: Deps, userId: bigint, chatId: number, seq: number) => {
  const result = await transaction(deps, async (tx) => {
    const { chat, member } = await requireMember(tx, chatId, userId, 'update');
    const current = Number(member.readUpTo);
    const next = advanceReadMarker(current, seq, Number(chat.lastSeq));
    const small = showsReaders(chat.memberCount, deps.env.READ_RECEIPT_MAX_MEMBERS);
    const blocks = await blocksBetween(tx, userId, peerOf(chat, userId));
    if (next > current) {
      await tx.membership.update({
        where: { chatId_userId: { chatId, userId } },
        data: { readUpTo: next },
      });
      const now = await deps.clock.now();
      await recordChanges(tx, now, { kind: 'unread', userId, chatId: chat.id });
      // In a large group nobody sees receipts: only the reader's devices are told.
      if (small) await recordChanges(tx, now, { kind: 'read', chatId: chat.id, ref: userId });
    }
    const [unread] = await unreadChanges(tx, userId, [chat.id], 0);
    return {
      readUpTo: next,
      unread: unread?.count ?? 0,
      moved: next > current,
      announce: small && !blocks.blockedByPeer && !blocks.blockingPeer,
      epoch: Number(chat.membershipEpoch),
    };
  });
  if (result.moved) {
    deps.publisher.hintUser(Number(userId));
    const change = {
      type: 'read' as const,
      chatId,
      userId: Number(userId),
      readUpTo: result.readUpTo,
    };
    if (result.announce) deps.publisher.toChat(chatId, result.epoch, [change]);
  }
  return { readUpTo: result.readUpTo, unread: result.unread };
};

/** Who read a message: only in chats up to the configured size. */
export const readersOf = async (deps: Deps, userId: bigint, chatId: number, seq: number) => {
  const { chat, member } = await requireMember(deps.db, chatId, userId);
  await requireMessage(deps.db, member, seq);
  if (!showsReaders(chat.memberCount, deps.env.READ_RECEIPT_MAX_MEMBERS)) {
    throw apiError('NOT_ALLOWED');
  }
  const blocks = await blocksBetween(deps.db, userId, peerOf(chat, userId));
  if (blocks.blockedByPeer) return { readers: [] };
  const rows = await deps.db.$queryRaw<{ id: bigint; username: string }[]>`
    SELECT u.id, u.username FROM messages x
    JOIN memberships m ON m.chat_id = x.chat_id AND m.removed_at IS NULL
      AND m.user_id <> x.sender_id AND m.joined_seq < x.seq AND m.read_up_to >= x.seq
    JOIN users u ON u.id = m.user_id
    WHERE x.chat_id = ${chatId} AND x.seq = ${seq}
    ORDER BY u.username`;
  return { readers: rows.map((row) => ({ userId: Number(row.id), username: row.username })) };
};
