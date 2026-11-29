import { enqueueJob } from '@messenger/db/outbox';
import { hash } from '@node-rs/argon2';
import type { resetConfirmSchema } from '@messenger/shared/schemas/api/auth';
import type { z } from 'zod';
import { limitRule } from '@messenger/shared/limits/sliding-window';
import { apiError, isApiError } from '../../../common/api-error';
import { revokeSessions } from '../repo/sessions.repo';
import { digest, newToken } from '../secrets';
import type { AuthDeps } from './deps';

/** Silent for unknown emails. */
export const requestPasswordReset = async (
  { db, clock, env, limiter }: AuthDeps,
  email: string,
): Promise<void> => {
  try {
    await limiter.take({
      key: `reset:${digest(email).toString('base64url')}`,
      rule: limitRule(env.LIMIT_RESET_MAX, env.LIMIT_RESET_WINDOW_S),
      onFailure: 'closed',
    });
  } catch (error) {
    // No more mail to this address, and the same answer as ever.
    if (isApiError(error, 'RATE_LIMITED')) return;
    throw error;
  }
  const token = newToken();
  const now = await clock.now();
  const expiresAt = new Date(now.getTime() + env.PASSWORD_RESET_TTL_MINUTES * 60_000);
  await db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) return;
    await tx.emailToken.create({
      data: { userId: user.id, kind: 'reset', tokenHash: digest(token), expiresAt },
    });
    const url = `${env.APP_PUBLIC_URL}/reset-password?token=${token}`;
    await enqueueJob(tx, 'email', { template: 'passwordReset', to: email, url }, now);
  });
};

/** A new password ends every session of the account. */
export const resetPassword = async (
  { db, clock, sessions }: AuthDeps,
  input: z.infer<typeof resetConfirmSchema>,
): Promise<void> => {
  const passwordHash = await hash(input.password);
  const now = await clock.now();
  const ended = await db.$transaction(async (tx) => {
    const [used] = await tx.emailToken.updateManyAndReturn({
      where: { tokenHash: digest(input.token), usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (!used) throw apiError('TOKEN_INVALID');
    await tx.user.update({ where: { id: used.userId }, data: { passwordHash } });
    await tx.emailToken.updateMany({
      where: { userId: used.userId, usedAt: null },
      data: { usedAt: now },
    });
    return revokeSessions(tx, { userId: used.userId }, now);
  });
  await sessions.revoked(ended);
};
