import type { Db } from '@messenger/db/client';
import type { ModeratedUser } from '@messenger/shared/schemas/api/users';
import { apiError } from '../../../common/api-error';
import { revokeSessions } from '../../auth/repo/sessions.repo';

export const findUsers = async (db: Db, prefix: string): Promise<ModeratedUser[]> => {
  const users = await db.user.findMany({
    where: { username: { startsWith: prefix } },
    orderBy: { username: 'asc' },
    take: 20,
  });
  return users.map((user) => ({
    id: Number(user.id),
    username: user.username,
    isModerator: user.isModerator,
    bannedAt: user.bannedAt?.toISOString() ?? null,
  }));
};

/** Bans across the whole service and ends every session. Returns the ended sessions. */
export const banUser = async (db: Db, userId: bigint, now: Date): Promise<readonly bigint[]> =>
  db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) throw apiError('NOT_FOUND');
    if (user.isModerator) throw apiError('NOT_ALLOWED');
    await tx.user.updateMany({ where: { id: userId, bannedAt: null }, data: { bannedAt: now } });
    return revokeSessions(tx, { userId }, now);
  });

export const unbanUser = async (db: Db, userId: bigint): Promise<void> => {
  const found = await db.user.updateMany({ where: { id: userId }, data: { bannedAt: null } });
  if (found.count === 0) throw apiError('NOT_FOUND');
};
