import type { Db } from '@messenger/db/client';
import type { Presence } from '@messenger/shared/schemas/socket';
import type { PresenceStore } from './presence.store';

/** The people among `userIds` who share a current chat with the watcher. */
export const sharingChats = async (
  db: Db,
  watcherId: number,
  userIds: readonly number[],
): Promise<number[]> => {
  const rows = await db.$queryRaw<{ user_id: bigint }[]>`
    SELECT DISTINCT theirs.user_id FROM memberships mine
    JOIN memberships theirs ON theirs.chat_id = mine.chat_id AND theirs.removed_at IS NULL
    WHERE mine.user_id = ${watcherId} AND mine.removed_at IS NULL
      AND theirs.user_id = ANY(${[...userIds]}::bigint[]) AND theirs.user_id <> ${watcherId}`;
  return rows.map((row) => Number(row.user_id));
};

/**
 * What a watcher may know of each person: a blocker shows as permanently away, and a
 * hidden "last seen" is never sent.
 */
export const presenceFor = async (
  db: Db,
  store: PresenceStore,
  watcherId: number,
  userIds: readonly number[],
): Promise<Presence[]> => {
  if (userIds.length === 0) return [];
  const online = await store.onlineUsers(userIds).catch(() => new Set<number>());
  const users = await db.user.findMany({ where: { id: { in: [...userIds] } } });
  const blocks = await db.block.findMany({
    where: { blockedId: watcherId, blockerId: { in: [...userIds] }, active: true },
  });
  const blockers = new Set(blocks.map((block) => Number(block.blockerId)));
  return users.map((user) => {
    const userId = Number(user.id);
    const blocked = blockers.has(userId);
    const isOnline = !blocked && online.has(userId);
    const hidden = blocked || user.hideLastSeen || isOnline;
    return {
      userId,
      online: isOnline,
      lastSeenAt: hidden ? null : (user.lastSeenAt?.toISOString() ?? null),
    };
  });
};
