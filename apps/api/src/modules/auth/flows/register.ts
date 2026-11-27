import { enqueueJob } from '@messenger/db/outbox';
import { limitRule } from '@messenger/shared/limits/sliding-window';
import type { registerSchema } from '@messenger/shared/schemas/api/auth';
import { hash } from '@node-rs/argon2';
import { Prisma } from '@messenger/db/client';
import type { z } from 'zod';
import { apiError } from '../../../common/api-error';
import { digest, newToken } from '../secrets';
import type { AuthDeps } from './deps';

const usernameTaken = () =>
  apiError('USERNAME_TAKEN', { fields: { username: 'this username is taken' } });

/**
 * Answers the same way whether or not the email has an account. The account itself is
 * created only by the emailed link.
 */
export const register = async (
  { db, clock, env, limiter }: AuthDeps,
  input: z.infer<typeof registerSchema>,
  ip: string,
): Promise<void> => {
  await limiter.take({
    key: `register:${ip}`,
    rule: limitRule(env.LIMIT_REGISTER_MAX, env.LIMIT_REGISTER_WINDOW_S),
    onFailure: 'closed',
  });
  const { email, username, password } = input;
  if (await db.user.findUnique({ where: { username }, select: { id: true } })) {
    throw usernameTaken();
  }
  const passwordHash = await hash(password);
  const token = newToken();
  const now = await clock.now();
  const expiresAt = new Date(now.getTime() + env.EMAIL_CONFIRM_TTL_HOURS * 3_600_000);
  await db.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      const url = `${env.APP_PUBLIC_URL}/login`;
      await enqueueJob(tx, 'email', { template: 'alreadyRegistered', to: email, url }, now);
      return;
    }
    await tx.pendingRegistration.create({
      data: { tokenHash: digest(token), email, username, passwordHash, expiresAt },
    });
    const url = `${env.APP_PUBLIC_URL}/confirm?token=${token}`;
    await enqueueJob(tx, 'email', { template: 'confirm', to: email, url }, now);
  });
};

export const confirmRegistration = async (
  { db, clock }: AuthDeps,
  token: string,
): Promise<void> => {
  const now = await clock.now();
  try {
    await db.$transaction(async (tx) => {
      // Deleting first makes the link single use, even under concurrent clicks.
      const [pending] = await tx.$queryRaw<
        { email: string; username: string; password_hash: string }[]
      >`DELETE FROM pending_registrations
        WHERE token_hash = ${digest(token)} AND expires_at > ${now}
        RETURNING email, username, password_hash`;
      if (!pending) throw apiError('TOKEN_INVALID');
      const { email, username, password_hash: passwordHash } = pending;
      if (await tx.user.findUnique({ where: { email } })) throw apiError('TOKEN_INVALID');
      await tx.user.create({
        data: { email, username, passwordHash, emailConfirmedAt: now, createdAt: now },
      });
      await tx.pendingRegistration.deleteMany({ where: { email } });
    });
  } catch (error) {
    // Someone else confirmed the same username first; the link stays usable.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw usernameTaken();
    }
    throw error;
  }
};
