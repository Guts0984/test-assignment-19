import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Proof that an account was signed in on this browser before. Its attempts are then
 * counted apart from strangers', even behind the same address.
 */
const mac = (secret: string, userId: bigint, nonce: string): string =>
  createHmac('sha256', secret).update(`device-cookie:${userId}:${nonce}`).digest('base64url');

export const signDevice = (secret: string, userId: bigint, nonce: string): string =>
  `${userId}.${nonce}.${mac(secret, userId, nonce)}`;

/** The nonce of a genuine cookie of this user, or null. */
export const knownDevice = (
  secret: string,
  userId: bigint,
  cookie: string | undefined,
): string | null => {
  const [owner, nonce, given] = cookie?.split('.') ?? [];
  if (owner !== String(userId) || !nonce || !given) return null;
  const expected = Buffer.from(mac(secret, userId, nonce));
  const actual = Buffer.from(given);
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? nonce : null;
};
