import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import type { Client, ClientOptions } from './client';
import type { Stack } from './stack';

export const PASSWORD = 'correct horse battery';
let passwordHash: Promise<string> | undefined;

export interface Account {
  readonly id: number;
  readonly username: string;
  readonly email: string;
}

/** An account inserted directly, for tests that are not about registration. */
export const createAccount = async (
  stack: Stack,
  data: { isModerator?: boolean; username?: string } = {},
): Promise<Account> => {
  const username = data.username ?? `u_${randomBytes(6).toString('hex')}`;
  const email = `${username}@attack.test`;
  const user = await stack.db.user.create({
    data: {
      username,
      email,
      passwordHash: await (passwordHash ??= hash(PASSWORD)),
      isModerator: data.isModerator ?? false,
      emailConfirmedAt: stack.clock.now(),
      createdAt: stack.clock.now(),
    },
  });
  return { id: Number(user.id), username, email };
};

export interface Device {
  readonly user: Account;
  readonly sessionId: number;
  readonly token: string;
  /** Carries the access token and the refresh cookie. */
  readonly api: Client;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- names the expected body
export const expectStatus = <T>(
  reply: { status: number; text: string; body: unknown },
  status: number,
): T => {
  if (reply.status !== status) {
    throw new Error(`expected ${status}, got ${reply.status}: ${reply.text}`);
  }
  return reply.body as T;
};

/** Signs in through the real endpoint: one device of the user. */
export const signIn = async (
  stack: Stack,
  user: Account,
  options: Omit<ClientOptions, 'base'> & { copy?: number } = {},
): Promise<Device> => {
  const anonymous = stack.client(options.copy ?? 0, options);
  const reply = await anonymous.post('/api/auth/login', { email: user.email, password: PASSWORD });
  const session = expectStatus<{ accessToken: string; sessionId: number }>(reply, 200);
  return {
    user,
    sessionId: session.sessionId,
    token: session.accessToken,
    api: anonymous.as(session.accessToken),
  };
};

export const newDevice = async (
  stack: Stack,
  options: Parameters<typeof signIn>[2] & { isModerator?: boolean } = {},
): Promise<Device> => signIn(stack, await createAccount(stack, options), options);
