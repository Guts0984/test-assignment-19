import { randomUUID } from 'node:crypto';
import { enqueueJob } from '@messenger/db/outbox';
import { limitRule } from '@messenger/shared/limits/sliding-window';
import type { loginSchema, Session } from '@messenger/shared/schemas/api/auth';
import { hash, verify } from '@node-rs/argon2';
import type { z } from 'zod';
import { apiError, isApiError } from '../../../common/api-error';
import { knownDevice, signDevice } from '../domain/device-cookie';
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
  /** Null where the browser is not being introduced, as on a refresh. */
  readonly deviceCookie: string | null;
}

interface Attempted {
  readonly ip: string;
  readonly device: string | undefined;
}

// Verified against when the email is unknown, so both cases take the same time.
let decoy: Promise<string> | undefined;
const decoyHash = () => (decoy ??= hash('decoy-password-for-unknown-accounts'));

/**
 * Failed attempts count per address over all accounts, and per account and address. A
 * browser the owner signed in on before has a budget of its own, so strangers behind the
 * same address cannot lock it out. Addresses the account never used also share an
 * account-wide budget; when that is spent, each new address still gets a few first
 * attempts: guessing stays slow, and nobody can lock the owner out of a new device.
 */
const reserveAttempt = async (
  { db, env, limiter }: AuthDeps,
  email: string,
  userId: bigint | undefined,
  { ip, device }: Attempted,
) => {
  const account = digest(email).toString('base64url');
  const take = (key: string, max: number) =>
    limiter.take({
      key,
      rule: limitRule(max, env.LIMIT_LOGIN_WINDOW_S),
      onFailure: 'closed',
    });
  const refusedAsNull = (error: unknown): null => {
    if (isApiError(error, 'RATE_LIMITED')) return null;
    throw error;
  };
  const nonce = userId ? knownDevice(env.JWT_ACCESS_SECRET, userId, device) : null;
  if (nonce) return [await take(`login-device:${account}:${nonce}`, env.LIMIT_LOGIN_MAX)];
  const address = await take(`login-address:${ip}`, env.LIMIT_LOGIN_ADDRESS_MAX);
  const own = await take(`login:${account}:${ip}`, env.LIMIT_LOGIN_MAX);
  const known = userId && (await db.session.findFirst({ where: { userId, ip } }));
  if (known) return [address, own];
  // Spent by the first attempts of an address, whoever pays for them.
  const first = await take(`login-first:${account}:${ip}`, env.LIMIT_LOGIN_FIRST_MAX).catch(
    refusedAsNull,
  );
  const shared = take(`login-account:${account}`, env.LIMIT_LOGIN_ACCOUNT_MAX);
  if (!first) return [address, own, await shared];
  const budget = await shared.catch(refusedAsNull);
  return budget ? [address, own, first, budget] : [address, own, first];
};

export const login = async (
  deps: AuthDeps,
  input: z.infer<typeof loginSchema>,
  client: Client,
  device?: string,
): Promise<SignedIn> => {
  const { db, clock, env, tokens } = deps;
  const user = await db.user.findUnique({ where: { email: input.email } });
  const slots = await reserveAttempt(deps, input.email, user?.id, { ip: client.ip, device });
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
    deviceCookie: signDevice(env.JWT_ACCESS_SECRET, user.id, randomUUID()),
    session: {
      accessToken: await tokens.sign(claims, now),
      expiresInSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      sessionId: Number(created.sessionId),
      user: created.me,
    },
  };
};
