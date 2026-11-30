import type { Prisma } from '@messenger/db/client';
import { digest, newToken } from '../secrets';

type Tx = Prisma.TransactionClient;

/** Ends sessions: their refresh and push tokens stop working. Returns the ended ids. */
export const revokeSessions = async (
  tx: Tx,
  where: Prisma.SessionWhereInput,
  now: Date,
): Promise<readonly bigint[]> => {
  const ended = await tx.session.updateManyAndReturn({
    where: { ...where, revokedAt: null },
    data: { revokedAt: now, pushToken: null },
    select: { id: true },
  });
  return ended.map((session) => session.id);
};

export const issueRefreshToken = async (
  tx: Tx,
  sessionId: bigint,
  now: Date,
  ttlDays: number,
  parentId: bigint | null = null,
): Promise<{ readonly id: bigint; readonly token: string }> => {
  const token = newToken();
  const expiresAt = new Date(now.getTime() + ttlDays * 86_400_000);
  const row = await tx.refreshToken.create({
    data: { sessionId, parentId, tokenHash: digest(token), createdAt: now, expiresAt },
    select: { id: true },
  });
  return { id: row.id, token };
};
