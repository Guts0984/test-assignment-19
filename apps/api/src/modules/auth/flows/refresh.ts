import { apiError } from '../../../common/api-error';
import { decideRefresh } from '../domain/refresh';
import { readMe } from '../repo/me.repo';
import { issueRefreshToken, revokeSessions } from '../repo/sessions.repo';
import { digest } from '../secrets';
import type { AuthDeps } from './deps';
import type { SignedIn } from './login';

export const refresh = async (deps: AuthDeps, presented: string | undefined): Promise<SignedIn> => {
  const { db, clock, env, tokens, sessions } = deps;
  if (!presented) throw apiError('TOKEN_INVALID');
  const now = await clock.now();
  const outcome = await db.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM refresh_tokens WHERE token_hash = ${digest(presented)} FOR UPDATE`;
    if (!locked) return null;
    const token = await tx.refreshToken.findUniqueOrThrow({ where: { id: locked.id } });
    const session = await tx.session.findUniqueOrThrow({ where: { id: token.sessionId } });
    const successor = token.replacedBy
      ? await tx.refreshToken.findUnique({ where: { id: token.replacedBy } })
      : null;
    const decision = decideRefresh(
      {
        sessionRevoked: session.revokedAt !== null,
        expiresAt: token.expiresAt,
        usedAt: token.usedAt,
        successorUnused: successor !== null && successor.usedAt === null,
      },
      now,
      env.REFRESH_REUSE_GRACE_SECONDS * 1000,
    );
    if (decision === 'invalid') return null;
    if (decision === 'reuse') {
      return { revoked: await revokeSessions(tx, { id: session.id }, now) };
    }
    if (successor) await tx.refreshToken.delete({ where: { id: successor.id } });
    const next = await issueRefreshToken(tx, session.id, now, env.REFRESH_TOKEN_TTL_DAYS);
    await tx.refreshToken.update({
      where: { id: token.id },
      data: { usedAt: token.usedAt ?? now, replacedBy: next.id },
    });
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
