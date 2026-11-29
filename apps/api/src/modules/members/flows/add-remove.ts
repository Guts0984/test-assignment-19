import { canLeave, canManageGroup, canRemoveMember } from '@messenger/shared/permissions/group';
import { apiError, unwrap } from '../../../common/api-error';
import { lockChat, requireMember, roleOf } from '../../core/access';
import { transaction, type Deps } from '../../core/deps';
import { lockGroupAs, requireInvitable, targetOf } from './guards';
import { addToChat, dropFromChat } from './membership';

/** All or nothing. Current members are skipped. */
export const addMembers = async (
  deps: Deps,
  actorId: bigint,
  chatId: number,
  userIds: readonly number[],
): Promise<void> => {
  const result = await transaction(deps, async (tx) => {
    const { chat } = await lockGroupAs(tx, chatId, actorId, ({ member }) =>
      canManageGroup(roleOf(member)),
    );
    const current = await tx.membership.findMany({
      where: { chatId, userId: { in: userIds.map(BigInt) }, removedAt: null },
    });
    const present = new Set(current.map((member) => Number(member.userId)));
    const added = userIds.filter((id) => !present.has(id));
    await requireInvitable(tx, actorId, added);
    const now = await deps.clock.now();
    for (const id of added) {
      await addToChat(tx, chat, BigInt(id), 'member', deps.env.GROUP_MAX_MEMBERS, now);
    }
    return { added, epoch: Number(chat.membershipEpoch) };
  });
  if (result.added.length === 0) return;
  await deps.publisher.joined(chatId, result.added);
  deps.publisher.hintChat(chatId, result.epoch);
};

/** Returns once the removed member's connections have stopped receiving the chat. */
const announceRemoval = async (deps: Deps, chatId: number, userId: number, epoch: number) => {
  await deps.publisher.removed(chatId, userId, epoch);
  deps.publisher.hintUser(userId);
  deps.publisher.hintChat(chatId, epoch);
};

export const leaveChat = async (deps: Deps, userId: bigint, chatId: number): Promise<void> => {
  const epoch = await transaction(deps, async (tx) => {
    await lockChat(tx, chatId);
    const { chat, member } = await requireMember(tx, chatId, userId, 'update');
    if (chat.type !== 'group') throw apiError('NOT_ALLOWED');
    unwrap(canLeave(roleOf(member), chat.memberCount - 1));
    return dropFromChat(tx, chat, member, 'left', await deps.clock.now());
  });
  await announceRemoval(deps, chatId, Number(userId), epoch);
};

/** Idempotent: removing an already removed member succeeds. */
export const removeMember = async (
  deps: Deps,
  actorId: bigint,
  chatId: number,
  userId: number,
): Promise<void> => {
  if (BigInt(userId) === actorId) {
    await leaveChat(deps, actorId, chatId);
    return;
  }
  const epoch = await transaction(deps, async (tx) => {
    const { chat, member: actor } = await lockGroupAs(tx, chatId, actorId, ({ member }) =>
      canManageGroup(roleOf(member)),
    );
    const target = await targetOf(tx, chatId, userId);
    if (target.member.removedAt) return Number(chat.membershipEpoch);
    unwrap(canRemoveMember(roleOf(actor), { role: target.role, isSelf: false }));
    return dropFromChat(tx, chat, target.member, 'removed', await deps.clock.now());
  });
  await announceRemoval(deps, chatId, userId, epoch);
};
