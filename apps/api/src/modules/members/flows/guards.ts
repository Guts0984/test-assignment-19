import type { Permission } from '@messenger/shared/permissions/roles';
import { apiError, unwrap } from '../../../common/api-error';
import { lockChat, requireMember, requireWrite, roleOf, type Access } from '../../core/access';
import type { Tx } from '../../core/deps';

/** Locks the group and checks that the caller's role allows the action. */
export const lockGroupAs = async (
  tx: Tx,
  chatId: number,
  userId: bigint,
  allow: (access: Access) => Permission,
): Promise<Access> => {
  await lockChat(tx, chatId);
  const access = await requireMember(tx, chatId, userId, 'share');
  if (access.chat.type !== 'group') throw apiError('NOT_ALLOWED');
  await requireWrite(tx, access);
  unwrap(allow(access));
  return access;
};

export const targetOf = async (tx: Tx, chatId: number, userId: number) => {
  await tx.$queryRaw`SELECT 1 FROM memberships
    WHERE chat_id = ${chatId} AND user_id = ${userId} FOR UPDATE`;
  const member = await tx.membership.findUnique({
    where: { chatId_userId: { chatId, userId } },
  });
  if (!member) throw apiError('MEMBER_NOT_FOUND');
  return { member, role: roleOf(member) };
};

/** People the actor may add: real, not banned, and not blocking the actor. */
export const requireInvitable = async (tx: Tx, actorId: bigint, ids: readonly number[]) => {
  const wanted = ids.map(BigInt);
  const users = await tx.user.count({ where: { id: { in: wanted }, bannedAt: null } });
  if (users !== wanted.length) throw apiError('MEMBER_NOT_FOUND');
  const blocking = await tx.block.count({
    where: { blockerId: { in: wanted }, blockedId: actorId, active: true },
  });
  if (blocking > 0) throw apiError('CHAT_BLOCKED');
};
