import type { Me } from '@messenger/shared/schemas/api/auth';
import type { Prisma } from '@messenger/db/client';

export const readMe = async (db: Prisma.TransactionClient, userId: bigint): Promise<Me> => {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  return {
    id: Number(user.id),
    username: user.username,
    email: user.email,
    isModerator: user.isModerator,
    hideLastSeen: user.hideLastSeen,
  };
};
