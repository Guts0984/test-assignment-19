import { enqueueJob } from '@messenger/db/outbox';
import { limitRule } from '@messenger/shared/limits/sliding-window';
import type { loginSchema, Session } from '@messenger/shared/schemas/api/auth';
import { hash, verify } from '@node-rs/argon2';
import type { z } from 'zod';
import { apiError } from '../../../common/api-error';
import { readMe } from '../repo/me.repo';
import { issueRefreshToken } from '../repo/sessions.repo';
import { digest } from '../secrets';
import type { AuthDeps } from './deps';

export interface Client {
  readonly ip: string;
  readonly userAgent: string;
}

export interface SignedIn {
  readonly session: Session;
  readonly refreshToken: string;
}

// Verified against when the email is unknown, so both cases take the same time.
let decoy: Promise<string> | undefined;
const decoyHash = () => (decoy ??= hash('decoy-password-for-unknown-accounts'));

/**
 * Failed attempts count per account and address; addresses the account never used
 * also share one account-wide budget, so strangers cannot lock the owner out.
 */
const reserveAttempt = async (
  { db, env, limiter }: AuthDeps,
  email: string,
  userId: bigint | undefined,
  ip: string,
) => {
  const account = digest(email).toString('base64url');
  const rule = (max: number) => limitRule(max, env.LIMIT_LOGIN_WINDOW_S);
  const own = await limiter.take({
    key: `login:${account}:${ip}`,
    rule: rule(env.LIMIT_LOGIN_MAX),
    onFailure: 'closed',
  });
  const known = userId && (await db.session.findFirst({ where: { userId, ip } }));
  if (known) return [own];
  const shared = await limiter.take({
    key: `login-account:${account}`,
    rule: rule(env.LIMIT_LOGIN_ACCOUNT_MAX),
    onFailure: 'closed',
  });
  return [own, shared];
};

export const login = async (
  deps: AuthDeps,
  input: z.infer<typeof loginSchema>,
  client: Client,
): Promise<SignedIn> => {
  const { db, clock, env, tokens } = deps;
  const user = await db.user.findUnique({ where: { email: input.email } });
  const slots = await reserveAttempt(deps, input.email, user?.id, client.ip);
  const correct = await verify(user?.passwordHash ?? (await decoyHash()), input.password);
  if (!user || !correct) throw apiError('INVALID_CREDENTIALS');
  await Promise.all(slots.map((slot) => slot.refund()));
  const now = await clock.now();
  const created = await db.$transaction(async (tx) => {
    // Serialises with a ban, which updates this row.
    const [account] = await tx.$queryRaw<{ banned_at: Date | null }[]>`
      SELECT banned_at FROM users WHERE id = ${user.id} FOR SHARE`;
    if (account?.banned_at) throw apiError('ACCOUNT_BANNED');
    const earlier = await tx.session.findMany({
      where: { userId: user.id },
      select: { ip: true, userAgent: true },
    });
    const session = await tx.session.create({
      data: { userId: user.id, ...client, createdAt: now, lastActiveAt: now },
    });
    const refresh = await issueRefreshToken(tx, session.id, now, env.REFRESH_TOKEN_TTL_DAYS);
    const seen = earlier.some((s) => s.ip === client.ip && s.userAgent === client.userAgent);
    if (earlier.length > 0 && !seen) {
      const email = { template: 'newSignIn' as const, to: user.email, ...client };
      await enqueueJob(tx, 'email', email, now);
    }
    return { sessionId: session.id, refreshToken: refresh.token, me: await readMe(tx, user.id) };
  });
  const claims = { userId: user.id, sessionId: created.sessionId };
  return {
    refreshToken: created.refreshToken,
    session: {
      accessToken: await tokens.sign(claims, now),
      expiresInSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      sessionId: Number(created.sessionId),
      user: created.me,
    },
  };
};
