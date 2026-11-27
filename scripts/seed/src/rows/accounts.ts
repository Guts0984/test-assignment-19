import { issuePushToken } from '@messenger/shared/push/token';
import type { CopyValue } from '../domain/copy-format';
import { DEMO_COUNT, emailOf, MODERATOR_ID, usernameOf, type Profile } from '../domain/profile';

type Rows = Iterable<readonly CopyValue[]>;
const YEARS_AGO_MS = 740 * 24 * 3600 * 1000;
export const DEVICES_PER_DEMO_USER = 3;
const USER_AGENTS = ['Firefox on Linux', 'Chrome on macOS', 'Safari on iPhone'];

export const USER_COLUMNS = [
  'id',
  'email',
  'username',
  'password_hash',
  'is_moderator',
  'email_confirmed_at',
  'created_at',
] as const;

export function* userRows(profile: Profile, passwordHash: string, anchor: Date): Rows {
  const created = new Date(anchor.getTime() - YEARS_AGO_MS);
  for (let id = 1; id <= profile.users; id += 1) {
    yield [id, emailOf(id), usernameOf(id), passwordHash, id === MODERATOR_ID, created, created];
  }
}

export const SESSION_COLUMNS = [
  'user_id',
  'user_agent',
  'ip',
  'push_token',
  'created_at',
  'last_active_at',
] as const;

/** Demo users already have several devices, each with a push token. */
export function* sessionRows(pushSecret: string, anchor: Date): Rows {
  for (let userId = 1; userId <= DEMO_COUNT; userId += 1) {
    for (let device = 0; device < DEVICES_PER_DEMO_USER; device += 1) {
      const token = issuePushToken(pushSecret, `seed-${userId}-${device}`);
      yield [userId, USER_AGENTS[device] ?? 'Browser', '127.0.0.1', token, anchor, anchor];
    }
  }
}

export const BLOCK_COLUMNS = ['blocker_id', 'blocked_id', 'updated_at'] as const;

/** Each demo user blocks two ordinary users they have a direct chat with. */
export const blockRows = (
  directPeers: ReadonlyMap<number, readonly number[]>,
  anchor: Date,
): Rows =>
  [...directPeers].flatMap(([userId, peers]) =>
    peers
      .filter((peer) => peer > MODERATOR_ID)
      .slice(0, 2)
      .map((peer) => [userId, peer, anchor] as const),
  );
