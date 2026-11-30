import type { Chat, Membership, Message } from '@messenger/db/client';
import { canWrite, isInHistory } from '@messenger/shared/permissions/chat';
import type { Role } from '@messenger/shared/permissions/roles';
import { apiError, unwrap } from '../../common/api-error';
import type { Tx } from './deps';

export type { Chat, Membership, Message };

export interface Access {
  readonly chat: Chat;
  readonly member: Membership;
}

export const roleOf = (member: Membership): Role => member.role as Role;

/** Takes the chat's row lock. Lock order everywhere: chat, then membership, then message. */
export const lockChatRow = async (tx: Tx, chatId: number): Promise<void> => {
  await tx.$queryRaw`SELECT 1 FROM chats WHERE id = ${chatId} FOR UPDATE`;
};

export const lockChat = async (tx: Tx, chatId: number): Promise<Chat> => {
  await lockChatRow(tx, chatId);
  const chat = await tx.chat.findUnique({ where: { id: chatId } });
  if (!chat) throw apiError('CHAT_NOT_FOUND');
  return chat;
};

export type MemberLock = 'none' | 'share' | 'update';

const lockMember = async (tx: Tx, chatId: number, userId: bigint, lock: MemberLock) => {
  if (lock === 'share') {
    await tx.$queryRaw`SELECT 1 FROM memberships
      WHERE chat_id = ${chatId} AND user_id = ${userId} FOR SHARE`;
  }
  if (lock === 'update') {
    await tx.$queryRaw`SELECT 1 FROM memberships
      WHERE chat_id = ${chatId} AND user_id = ${userId} FOR UPDATE`;
  }
};

/** The caller's current membership, or "chat not found": foreign chats do not exist. */
export const requireMember = async (
  tx: Tx,
  chatId: number,
  userId: bigint,
  lock: MemberLock = 'none',
): Promise<Access> => {
  await lockMember(tx, chatId, userId, lock);
  const member = await tx.membership.findUnique({
    where: { chatId_userId: { chatId, userId } },
  });
  if (!member || member.removedAt) throw apiError('CHAT_NOT_FOUND');
  const chat = await tx.chat.findUniqueOrThrow({ where: { id: chatId } });
  return { chat, member };
};

export const peerOf = (chat: Chat, userId: bigint): bigint | null => {
  if (chat.type !== 'direct') return null;
  return chat.dmUserLow === userId ? chat.dmUserHigh : chat.dmUserLow;
};

/** Which side of a direct chat has blocked the other. */
export const blocksBetween = async (tx: Tx, userId: bigint, peerId: bigint | null) => {
  if (peerId === null) return { blockedByPeer: false, blockingPeer: false };
  const rows = await tx.block.findMany({
    where: {
      active: true,
      OR: [
        { blockerId: userId, blockedId: peerId },
        { blockerId: peerId, blockedId: userId },
      ],
    },
  });
  return {
    blockedByPeer: rows.some((row) => row.blockerId === peerId),
    blockingPeer: rows.some((row) => row.blockerId === userId),
  };
};

/** Rejects writes into a chat from banned and blocked users. */
export const requireWrite = async (tx: Tx, { chat, member }: Access): Promise<void> => {
  const user = await tx.user.findUniqueOrThrow({ where: { id: member.userId } });
  const blocks = await blocksBetween(tx, member.userId, peerOf(chat, member.userId));
  unwrap(
    canWrite({
      banned: user.bannedAt !== null,
      isMember: member.removedAt === null && chat.archivedAt === null,
      chatType: chat.type as 'direct' | 'group',
      ...blocks,
    }),
  );
};

/** A message the member can see: within their history and not deleted for them. */
export const requireMessage = async (tx: Tx, member: Membership, seq: number): Promise<Message> => {
  const where = { chatId: member.chatId, seq: BigInt(seq) };
  const message = await tx.message.findUnique({ where: { chatId_seq: where } });
  const hidden = await tx.hiddenMessage.findUnique({
    where: { userId_chatId_seq: { userId: member.userId, ...where } },
  });
  if (!message || hidden || !isInHistory(seq, Number(member.historyFromSeq))) {
    throw apiError('MESSAGE_NOT_FOUND');
  }
  return message;
};
