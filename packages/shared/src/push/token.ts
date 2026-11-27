import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Device tokens are issued by the push stub: `pt1.<id>.<hmac>`. The API accepts only
 * tokens carrying a valid signature. Server-side only.
 */
const PREFIX = 'pt1';

const sign = (secret: string, id: string): string =>
  createHmac('sha256', secret).update(`${PREFIX}.${id}`).digest('base64url');

export const issuePushToken = (secret: string, id: string): string =>
  `${PREFIX}.${id}.${sign(secret, id)}`;

export const isIssuedPushToken = (secret: string, token: string): boolean => {
  const [prefix, id, mac, ...rest] = token.split('.');
  if (prefix !== PREFIX || !id || !mac || rest.length > 0) return false;
  const expected = Buffer.from(sign(secret, id));
  const actual = Buffer.from(mac);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};
