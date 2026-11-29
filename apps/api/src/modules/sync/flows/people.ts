import type { Membership } from '@messenger/db/client';
import type { Change } from '@messenger/shared/schemas/changes';
import { showsReaders } from '@messenger/shared/permissions/chat';
import { peerOf } from '../../core/access';
import type { Tx } from '../../core/deps';
import type { Plan } from './plan';

type Members = ReadonlyMap<bigint, Membership>;

/** Chats whose receipts the user may see: small ones, and not where the peer blocked them. */
const receiptChats = async (
  tx: Tx,
  userId: bigint,
  chatIds: readonly bigint[],
  maxMembers: number,
): Promise<bigint[]> => {
  const chats = await tx.chat.findMany({ where: { id: { in: [...chatIds] } } });
  const blockers = await tx.block.findMany({ where: { blockedId: userId, active: true } });
  const blockedBy = new Set(blockers.map((block) => block.blockerId));
  return chats
    .filter((chat) => showsReaders(chat.memberCount, maxMembers))
    .filter((chat) => {
      const peer = peerOf(chat, userId);
      return peer === null || !blockedBy.has(peer);
    })
    .map((chat) => chat.id);
};

export const readChanges = async (
  tx: Tx,
  userId: bigint,
  members: Members,
  plan: Plan,
  maxMembers: number,
): Promise<Change[]> => {
  const singles = [...plan.readers.values()];
  const asked = [...new Set([...plan.allReaders, ...singles.map((r) => r.chatId)])];
  const shown = new Set(
    await receiptChats(
      tx,
      userId,
      asked.filter((id) => members.has(id)),
      maxMembers,
    ),
  );
  if (shown.size === 0) return [];
  const all = [...plan.allReaders].filter((id) => shown.has(id));
  const pairs = singles.filter((r) => shown.has(r.chatId));
  const rows = await tx.membership.findMany({
    where: {
      removedAt: null,
      userId: { not: userId },
      OR: [{ chatId: { in: all } }, ...pairs],
    },
  });
  return (
    rows
      // A marker that never moved past the join means nothing has been read.
      .filter((row) => row.readUpTo > row.joinedSeq)
      .map((row) => ({
        type: 'read',
        chatId: Number(row.chatId),
        userId: Number(row.userId),
        readUpTo: Number(row.readUpTo),
      }))
  );
};

export const deliveryChanges = async (tx: Tx, members: Members, plan: Plan): Promise<Change[]> => {
  const chatIds = [...plan.delivery].filter((id) => members.has(id));
  const rows = await tx.chatDelivery.findMany({ where: { chatId: { in: chatIds } } });
  return rows.map((row) => ({
    type: 'delivery',
    chatId: Number(row.chatId),
    topSeq: Number(row.topSeq),
    topUserId: Number(row.topUser),
    secondSeq: Number(row.secondSeq),
  }));
};

export const ownChanges = async (tx: Tx, userId: bigint, plan: Plan): Promise<Change[]> => {
  const blocks = await tx.block.findMany({
    where: { blockerId: userId, blockedId: { in: [...plan.blocks] } },
  });
  const changes: Change[] = blocks.map((block) => ({
    type: 'block',
    userId: Number(block.blockedId),
    blocked: block.active,
    rev: Number(block.rev),
  }));
  if (plan.settings) {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    changes.push({ type: 'settings', hideLastSeen: user.hideLastSeen, rev: Number(user.rev) });
  }
  return changes;
};
