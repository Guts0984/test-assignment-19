import type { createGroupSchema } from '@messenger/shared/schemas/api/chats';
import type { z } from 'zod';
import { apiError } from '../../../common/api-error';
import { blocksBetween } from '../../core/access';
import { transaction, type Deps, type Tx } from '../../core/deps';
import { requireInvitable } from '../../members/flows/guards';
import { addToChat } from '../../members/flows/membership';

const requireReachable = async (tx: Tx, userId: bigint, otherId: bigint): Promise<void> => {
  const other = await tx.user.findUnique({ where: { id: otherId } });
  if (!other || other.bannedAt) throw apiError('NOT_FOUND');
  const blocks = await blocksBetween(tx, userId, otherId);
  if (blocks.blockedByPeer) throw apiError('CHAT_BLOCKED');
  if (blocks.blockingPeer) throw apiError('BLOCKED_BY_YOU');
};

/** The one direct chat of two people, created on first use. */
export const openDirectChat = async (
  deps: Deps,
  userId: bigint,
  other: number,
): Promise<number> => {
  const otherId = BigInt(other);
  if (otherId === userId) {
    throw apiError('VALIDATION_FAILED', { fields: { userId: 'choose another person' } });
  }
  const [low, high] = userId < otherId ? [userId, otherId] : [otherId, userId];
  const where = { dmUserLow_dmUserHigh: { dmUserLow: low, dmUserHigh: high } };
  const existing = await deps.db.chat.findUnique({ where });
  if (existing) return Number(existing.id);
  const created = await transaction(deps, async (tx) => {
    await requireReachable(tx, userId, otherId);
    const now = await deps.clock.now();
    // Waits for a concurrent creation of the same pair, then does nothing.
    const [inserted] = await tx.$queryRaw<{ id: bigint }[]>`
      INSERT INTO chats (type, dm_user_low, dm_user_high, created_at)
      VALUES ('direct', ${low}, ${high}, ${now})
      ON CONFLICT (dm_user_low, dm_user_high) DO NOTHING RETURNING id`;
    if (!inserted) return null;
    const chat = await tx.chat.findUniqueOrThrow({ where: { id: inserted.id } });
    for (const id of [userId, otherId]) await addToChat(tx, chat, id, 'member', 2, now);
    return Number(chat.id);
  });
  if (created === null) {
    return Number((await deps.db.chat.findUniqueOrThrow({ where })).id);
  }
  await deps.publisher.joined(created, [Number(userId), other]);
  return created;
};

export const createGroup = async (
  deps: Deps,
  userId: bigint,
  input: z.infer<typeof createGroupSchema>,
): Promise<number> => {
  const key = `${userId}:${input.requestId.toLowerCase()}`;
  const members = input.memberIds.filter((id) => BigInt(id) !== userId);
  if (members.length + 1 > deps.env.GROUP_MAX_MEMBERS) throw apiError('MEMBER_LIMIT');
  const created = await transaction(deps, async (tx) => {
    const now = await deps.clock.now();
    const [inserted] = await tx.$queryRaw<{ id: bigint }[]>`
      INSERT INTO chats (type, title, history_visible, creation_key, created_at)
      VALUES ('group', ${input.title}, ${input.historyVisible}, ${key}, ${now})
      ON CONFLICT (creation_key) DO NOTHING RETURNING id`;
    if (!inserted) return null;
    await requireInvitable(tx, userId, members);
    const chat = await tx.chat.findUniqueOrThrow({ where: { id: inserted.id } });
    const max = deps.env.GROUP_MAX_MEMBERS;
    await addToChat(tx, chat, userId, 'owner', max, now);
    for (const id of members) await addToChat(tx, chat, BigInt(id), 'member', max, now);
    return Number(chat.id);
  });
  if (created === null) {
    const earlier = await deps.db.chat.findUniqueOrThrow({ where: { creationKey: key } });
    return Number(earlier.id);
  }
  await deps.publisher.joined(created, [Number(userId), ...members]);
  return created;
};
