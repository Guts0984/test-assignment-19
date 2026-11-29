import { recordChanges } from '@messenger/db/changes';
import { requireMember } from '../../core/access';
import { transaction, type Deps } from '../../core/deps';

/** `short` mutes for the configured hours, `forever` until undone, null unmutes. */
export const setMute = async (
  deps: Deps,
  userId: bigint,
  chatId: number,
  duration: 'short' | 'forever' | null,
): Promise<void> => {
  await transaction(deps, async (tx) => {
    const { member } = await requireMember(tx, chatId, userId, 'update');
    const now = await deps.clock.now();
    const until = new Date(now.getTime() + deps.env.MUTE_SHORT_HOURS * 3_600_000);
    const next = {
      mutedForever: duration === 'forever',
      mutedUntil: duration === 'short' ? until : null,
    };
    const same =
      member.mutedForever === next.mutedForever &&
      member.mutedUntil?.getTime() === next.mutedUntil?.getTime();
    if (same) return;
    await tx.membership.update({
      where: { chatId_userId: { chatId, userId } },
      data: { ...next, rev: { increment: 1 } },
    });
    await recordChanges(tx, now, { kind: 'self', userId, chatId: member.chatId });
  });
  deps.publisher.hintUser(Number(userId));
};
