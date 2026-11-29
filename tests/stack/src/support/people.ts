import { createClient } from '../../../../apps/api/test/attacker/client';
import { expectStatus, type Device } from '../../../../apps/api/test/attacker/users';
import { env } from '../config/env';

export const base = env.APP_PUBLIC_URL;

interface Session {
  readonly accessToken: string;
  readonly sessionId: number;
  readonly user: { readonly id: number; readonly username: string; readonly email: string };
}

/** One device of a seeded user, signed in through nginx. */
export const signIn = async (username: string, at: string = base): Promise<Device> => {
  const anonymous = createClient({ base: at });
  const reply = await anonymous.post('/api/auth/login', {
    email: `${username}@seed.test`,
    password: env.SEED_DEMO_PASSWORD,
  });
  const { accessToken, sessionId, user } = expectStatus<Session>(reply, 200);
  return { user, sessionId, token: accessToken, api: anonymous.as(accessToken) };
};

/** `count` seeded users that are not demo accounts, from user number `first`. */
export const crowd = async (count: number, first = 100): Promise<Device[]> => {
  const devices: Device[] = [];
  for (let at = 0; at < count; at += 8) {
    const size = Math.min(8, count - at);
    const batch = Array.from({ length: size }, (_, i) => signIn(`user${first + at + i}`));
    devices.push(...(await Promise.all(batch)));
  }
  return devices;
};
