import { recordChanges } from '@messenger/db/changes';
import type { Db } from '@messenger/db/client';
import type { Profile, UserSummary } from '@messenger/shared/schemas/api/users';

const PAGE = 20;
/** `_` and `%` are wildcards in LIKE; usernames may contain the former. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, '\\$&');

export const searchUsers = async (
  db: Db,
  viewerId: bigint,
  query: string,
): Promise<UserSummary[]> => {
  const rows = await db.$queryRaw<{ id: bigint; username: string }[]>`
    SELECT id, username FROM users
    WHERE username LIKE ${`${escapeLike(query)}%`} AND banned_at IS NULL AND id <> ${viewerId}
    ORDER BY username LIMIT ${PAGE}`;
  return rows.map((row) => ({ id: Number(row.id), username: row.username }));
};

export const readProfile = async (
  db: Db,
  viewerId: bigint,
  userId: bigint,
): Promise<Profile | null> => {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) return null;
  const blocked = await db.block.findFirst({
    where: { blockerId: userId, blockedId: viewerId, active: true },
  });
  const hidden = viewerId !== userId && (user.hideLastSeen || blocked !== null);
  return {
    id: Number(user.id),
    username: user.username,
    lastSeenAt: hidden ? null : (user.lastSeenAt?.toISOString() ?? null),
  };
};

export const setHideLastSeen = async (
  db: Db,
  userId: bigint,
  hideLastSeen: boolean,
  now: Date,
): Promise<void> => {
  await db.$transaction(async (tx) => {
    const changed = await tx.user.updateMany({
      where: { id: userId, hideLastSeen: !hideLastSeen },
      data: { hideLastSeen, rev: { increment: 1 } },
    });
    if (changed.count > 0) await recordChanges(tx, now, { kind: 'settings', userId });
  });
};
