import { apiError } from '../../../common/api-error';
import { decideRefresh } from '../domain/refresh';
import { readMe } from '../repo/me.repo';
import { issueRefreshToken, revokeSessions } from '../repo/sessions.repo';
import { digest } from '../secrets';
import type { AuthDeps } from './deps';
import type { SignedIn } from './login';

/** Tokens given for one predecessor that stay valid until one of them is used. */
const MAX_SIBLINGS = 20;

export const refresh = async (deps: AuthDeps, presented: string | undefined): Promise<SignedIn> => {
  const { db, clock, env, tokens, sessions } = deps;
  if (!presented) throw apiError('TOKEN_INVALID');
  const now = await clock.now();
  const outcome = await db.$transaction(async (tx) => {
    const where = { tokenHash: digest(presented) };
    const found = await tx.refreshToken.findUnique({ where });
    if (!found) return null;
    // Refreshes of one session take turns; what they decide on is read after the lock.
    await tx.$queryRaw`SELECT 1 FROM sessions WHERE id = ${found.sessionId} FOR UPDATE`;
    const token = await tx.refreshToken.findUnique({ where });
    if (!token) return null;
    const session = await tx.session.findUniqueOrThrow({ where: { id: token.sessionId } });
    const used = (parentId: bigint, not: bigint) =>
      tx.refreshToken.count({ where: { parentId, id: { not }, usedAt: { not: null } } });
    const decision = decideRefresh(
      {
        sessionRevoked: session.revokedAt !== null,
        expiresAt: token.expiresAt,
        successorUsed: token.usedAt !== null && (await used(token.id, token.id)) > 0,
        siblingUsed: token.parentId !== null && (await used(token.parentId, token.id)) > 0,
      },
      now,
    );
    if (decision === 'invalid') return null;
    if (decision === 'reuse') {
      return { revoked: await revokeSessions(tx, { id: session.id }, now) };
    }
    const days = env.REFRESH_TOKEN_TTL_DAYS;
    const next = await issueRefreshToken(tx, session.id, now, days, token.id);
    if (token.usedAt === null) {
      await tx.refreshToken.update({ where: { id: token.id }, data: { usedAt: now } });
    } else {
      // A client that never hears an answer must not fill the table.
      await tx.$executeRaw`DELETE FROM refresh_tokens WHERE id IN (
        SELECT id FROM refresh_tokens WHERE parent_id = ${token.id}
        ORDER BY id DESC OFFSET ${MAX_SIBLINGS})`;
    }
    await tx.session.update({ where: { id: session.id }, data: { lastActiveAt: now } });
    return { session, refreshToken: next.token, me: await readMe(tx, session.userId) };
  });
  // Thrown outside the transaction so that a revocation stays committed.
  if (!outcome) throw apiError('TOKEN_INVALID');
  if ('revoked' in outcome) {
    await sessions.revoked(outcome.revoked);
    throw apiError('TOKEN_INVALID');
  }
  const claims = { userId: outcome.session.userId, sessionId: outcome.session.id };
  return {
    refreshToken: outcome.refreshToken,
    deviceCookie: null,
    session: {
      accessToken: await tokens.sign(claims, now),
      expiresInSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      sessionId: Number(outcome.session.id),
      user: outcome.me,
    },
  };
};

export const logout = async (deps: AuthDeps, presented: string | undefined): Promise<void> => {
  const { db, clock, sessions } = deps;
  if (!presented) return;
  const token = await db.refreshToken.findUnique({ where: { tokenHash: digest(presented) } });
  if (!token) return;
  const ended = await revokeSessions(db, { id: token.sessionId }, await clock.now());
  await sessions.revoked(ended);
};
