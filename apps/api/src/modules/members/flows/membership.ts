import { recordChanges } from '@messenger/db/changes';
import { historyFromOnJoin } from '@messenger/shared/permissions/chat';
import type { Role } from '@messenger/shared/permissions/roles';
import { apiError } from '../../../common/api-error';
import type { Chat, Membership } from '../../core/access';
import type { Tx } from '../../core/deps';

/**
 * Starts a membership period. The caller holds the chat's lock. The new member's read
 * marker starts at the end, and the membership revision survives earlier periods.
 */
export const addToChat = async (
  tx: Tx,
  chat: Chat,
  userId: bigint,
  role: Role,
  maxMembers: number,
  now: Date,
): Promise<{ readonly periodId: bigint }> => {
  // Counted by the update itself, so several additions in one transaction add up.
  const counted = await tx.chat.updateMany({
    where: { id: chat.id, memberCount: { lt: maxMembers } },
    data: { memberCount: { increment: 1 }, rev: { increment: 1 } },
  });
  if (counted.count === 0) throw apiError('MEMBER_LIMIT');
  const historyFrom =
    chat.type === 'direct' ? 0 : historyFromOnJoin(chat.historyVisible, Number(chat.lastSeq));
  const period = {
    role,
    joinedSeq: chat.lastSeq,
    historyFromSeq: BigInt(historyFrom),
    readUpTo: chat.lastSeq,
    mutedForever: false,
    mutedUntil: null,
    joinedAt: now,
    removedAt: null,
    removedSeq: null,
    removedReason: null,
  };
  await tx.membership.upsert({
    where: { chatId_userId: { chatId: chat.id, userId } },
    create: { chatId: chat.id, userId, ...period },
    update: { ...period, rev: { increment: 1 } },
  });
  const opened = await tx.membershipPeriod.create({
    data: {
      chatId: chat.id,
      userId,
      joinedSeq: chat.lastSeq,
      historyFromSeq: BigInt(historyFrom),
      joinedAt: now,
    },
  });
  await recordChanges(
    tx,
    now,
    { kind: 'chat', chatId: chat.id },
    { kind: 'joined', userId, chatId: chat.id },
  );
  return { periodId: opened.id };
};

/**
 * Ends a membership. The chat's lock fixes the removal seq: every message up to it was
 * sent before the removal, every later one is invisible to this user. Returns the new
 * membership epoch of the chat.
 */
export const dropFromChat = async (
  tx: Tx,
  chat: Chat,
  member: Membership,
  reason: 'left' | 'removed',
  now: Date,
): Promise<number> => {
  const { lastSeq, memberCount } = await tx.chat.findUniqueOrThrow({ where: { id: chat.id } });
  const last = memberCount === 1;
  await tx.membership.update({
    where: { chatId_userId: { chatId: chat.id, userId: member.userId } },
    data: {
      role: 'member',
      removedAt: now,
      removedSeq: lastSeq,
      removedReason: reason,
      rev: { increment: 1 },
    },
  });
  await tx.membershipPeriod.updateMany({
    where: { chatId: chat.id, userId: member.userId, removedAt: null },
    data: { removedAt: now, removedSeq: lastSeq },
  });
  const updated = await tx.chat.update({
    where: { id: chat.id },
    data: {
      memberCount: { decrement: 1 },
      rev: { increment: 1 },
      membershipEpoch: { increment: 1 },
      ...(last ? { archivedAt: now } : {}),
    },
  });
  await recordChanges(
    tx,
    now,
    { kind: 'chat', chatId: chat.id },
    { kind: 'removed', userId: member.userId, chatId: chat.id },
  );
  return Number(updated.membershipEpoch);
};
