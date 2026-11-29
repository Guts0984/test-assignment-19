import { recordChanges } from '@messenger/db/changes';
import { canManageGroup } from '@messenger/shared/permissions/group';
import { apiError, unwrap } from '../../../common/api-error';
import { lockChat, requireMember, requireMessage, requireWrite, roleOf } from '../../core/access';
import { transaction, type Deps } from '../../core/deps';

const MAX_PINS = 100;

/** Owners and admins pin in groups; both people may in a direct chat. Idempotent. */
export const setPinned = async (
  deps: Deps,
  userId: bigint,
  chatId: number,
  seq: number,
  pinned: boolean,
): Promise<void> => {
  const epoch = await transaction(deps, async (tx) => {
    await lockChat(tx, chatId);
    const access = await requireMember(tx, chatId, userId, 'share');
    await requireWrite(tx, access);
    if (access.chat.type === 'group') unwrap(canManageGroup(roleOf(access.member)));
    const message = await requireMessage(tx, access.member, seq);
    const now = await deps.clock.now();
    const key = { chatId: message.chatId, seq: message.seq };
    let changed: number;
    if (pinned) {
      if (message.state === 'deleted') throw apiError('MESSAGE_DELETED');
      const count = await tx.pin.count({ where: { chatId } });
      const data = [{ ...key, pinnedBy: userId, pinnedAt: now }];
      changed = (await tx.pin.createMany({ data, skipDuplicates: true })).count;
      if (changed > 0 && count >= MAX_PINS) throw apiError('CONFLICT');
    } else {
      changed = (await tx.pin.deleteMany({ where: key })).count;
    }
    if (changed > 0) {
      await tx.chat.update({ where: { id: chatId }, data: { rev: { increment: 1 } } });
      await recordChanges(tx, now, { kind: 'chat', chatId: message.chatId });
    }
    return Number(access.chat.membershipEpoch);
  });
  deps.publisher.hintChat(chatId, epoch);
};
