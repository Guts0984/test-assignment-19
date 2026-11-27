import type { Db } from '@messenger/db/client';
import { retryTransient } from '@messenger/db/retry';
import type { Device } from '@messenger/shared/schemas/api/auth';

export const listDevices = async (
  db: Db,
  userId: bigint,
  currentSessionId: bigint,
): Promise<Device[]> => {
  const sessions = await db.session.findMany({
    where: { userId, revokedAt: null },
    orderBy: [{ lastActiveAt: 'desc' }, { id: 'desc' }],
    take: 200,
  });
  return sessions.map((session) => ({
    id: Number(session.id),
    userAgent: session.userAgent,
    ip: session.ip,
    createdAt: session.createdAt.toISOString(),
    lastActiveAt: session.lastActiveAt.toISOString(),
    current: session.id === currentSessionId,
    hasPushToken: session.pushToken !== null,
  }));
};

/**
 * A push token belongs to one device: registering it moves it here. Assignments are
 * rare and touch two rows each, so one lock serialises them all.
 */
export const setPushToken = async (db: Db, sessionId: bigint, token: string): Promise<void> => {
  await retryTransient(() =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(727004)`;
      await tx.session.updateMany({ where: { pushToken: token }, data: { pushToken: null } });
      await tx.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { pushToken: token },
      });
    }),
  );
};
