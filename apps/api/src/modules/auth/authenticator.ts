import type { Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import { apiError } from '../../common/api-error';
import type { Auth } from '../../common/auth';
import type { AccessTokens } from './access-token';

export const AUTHENTICATOR = Symbol('AUTHENTICATOR');

/** Used by HTTP requests and socket handshakes alike. */
export type Authenticator = (token: string | undefined) => Promise<Auth>;

const ACTIVITY_RESOLUTION_MS = 60_000;

/**
 * A valid signature is not enough: the session and the account are read from Postgres
 * every time, so ending a device or banning a user works at once, with or without Redis.
 */
export const createAuthenticator =
  (db: Db, clock: Clock, tokens: AccessTokens): Authenticator =>
  async (token) => {
    const now = await clock.now();
    const claims = token ? await tokens.verify(token, now) : null;
    if (!claims) throw apiError('UNAUTHENTICATED');
    const session = await db.session.findUnique({ where: { id: claims.sessionId } });
    if (!session || session.userId !== claims.userId) throw apiError('UNAUTHENTICATED');
    const user = await db.user.findUnique({
      where: { id: claims.userId },
      select: { bannedAt: true, isModerator: true },
    });
    if (user?.bannedAt) throw apiError('ACCOUNT_BANNED');
    if (!user || session.revokedAt) throw apiError('UNAUTHENTICATED');
    if (now.getTime() - session.lastActiveAt.getTime() > ACTIVITY_RESOLUTION_MS) {
      await db.session.update({ where: { id: session.id }, data: { lastActiveAt: now } });
    }
    return { userId: claims.userId, sessionId: session.id, isModerator: user.isModerator };
  };
