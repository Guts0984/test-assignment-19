import { recordChanges } from '@messenger/db/changes';
import {
  canChangeRole,
  canManageGroup,
  canTransferOwnership,
} from '@messenger/shared/permissions/group';
import type { Role } from '@messenger/shared/permissions/roles';
import { apiError, unwrap } from '../../../common/api-error';
import { roleOf } from '../../core/access';
import { transaction, type Deps, type Tx } from '../../core/deps';
import { lockGroupAs, targetOf } from './guards';

const setRole = async (tx: Tx, chatId: number, userId: bigint, role: Role, now: Date) => {
  await tx.membership.update({
    where: { chatId_userId: { chatId, userId } },
    data: { role, rev: { increment: 1 } },
  });
  await recordChanges(tx, now, { kind: 'self', userId, chatId: BigInt(chatId) });
};

/** Member lists are fetched on demand; the chat revision tells devices to refetch. */
const touchChat = async (tx: Tx, chatId: number, now: Date) => {
  await tx.chat.update({ where: { id: chatId }, data: { rev: { increment: 1 } } });
  await recordChanges(tx, now, { kind: 'chat', chatId: BigInt(chatId) });
};

export const changeRole = async (
  deps: Deps,
  actorId: bigint,
  chatId: number,
  change: { readonly userId: number; readonly role: 'admin' | 'member' },
): Promise<void> => {
  const epoch = await transaction(deps, async (tx) => {
    const { chat, member } = await lockGroupAs(tx, chatId, actorId, (access) =>
      canManageGroup(roleOf(access.member)),
    );
    const target = await targetOf(tx, chatId, change.userId);
    if (target.member.removedAt) throw apiError('MEMBER_NOT_FOUND');
    const isSelf = target.member.userId === actorId;
    unwrap(canChangeRole(roleOf(member), { role: target.role, isSelf }, change.role));
    if (target.role !== change.role) {
      const now = await deps.clock.now();
      await setRole(tx, chatId, target.member.userId, change.role, now);
      await touchChat(tx, chatId, now);
    }
    return Number(chat.membershipEpoch);
  });
  deps.publisher.hintUser(change.userId);
  deps.publisher.hintChat(chatId, epoch);
};

export const transferOwnership = async (
  deps: Deps,
  actorId: bigint,
  chatId: number,
  userId: number,
): Promise<void> => {
  const epoch = await transaction(deps, async (tx) => {
    const { chat, member } = await lockGroupAs(tx, chatId, actorId, (access) =>
      canManageGroup(roleOf(access.member)),
    );
    const target = await targetOf(tx, chatId, userId);
    if (target.member.removedAt) throw apiError('MEMBER_NOT_FOUND');
    const isSelf = target.member.userId === actorId;
    unwrap(canTransferOwnership(roleOf(member), { role: target.role, isSelf }));
    const now = await deps.clock.now();
    // The old owner steps down first: a group never has two owners.
    await setRole(tx, chatId, actorId, 'admin', now);
    await setRole(tx, chatId, target.member.userId, 'owner', now);
    await touchChat(tx, chatId, now);
    return Number(chat.membershipEpoch);
  });
  deps.publisher.hintUser(Number(actorId));
  deps.publisher.hintUser(userId);
  deps.publisher.hintChat(chatId, epoch);
};
