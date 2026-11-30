import type { Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import { apiError } from '../../common/api-error';
import type { Auth } from '../../common/auth';
import type { AccessTokens } from './access-token';

export const AUTHENTICATOR = Symbol('AUTHENTICATOR');

/** Used by HTTP requests and socket handshakes alike. */
export type Authenticator = (token: string | undefined) => Promise<Auth>;

const ACTIVITY_RESOLUTION_MS = 60_000;

interface Found {
  readonly userId: bigint;
  readonly revokedAt: Date | null;
  readonly lastActiveAt: Date;
  readonly bannedAt: Date | null;
  readonly isModerator: boolean;
}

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
    const [found] = await db.$queryRaw<Found[]>`
      SELECT s.user_id AS "userId", s.revoked_at AS "revokedAt",
        s.last_active_at AS "lastActiveAt", u.banned_at AS "bannedAt",
        u.is_moderator AS "isModerator"
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ${claims.sessionId}`;
    if (!found || found.userId !== claims.userId) throw apiError('UNAUTHENTICATED');
    if (found.bannedAt) throw apiError('ACCOUNT_BANNED');
    if (found.revokedAt) throw apiError('UNAUTHENTICATED');
    if (now.getTime() - found.lastActiveAt.getTime() > ACTIVITY_RESOLUTION_MS) {
      const where = { id: claims.sessionId };
      await db.session.update({ where, data: { lastActiveAt: now } });
    }
    return { userId: claims.userId, sessionId: claims.sessionId, isModerator: found.isModerator };
  };
