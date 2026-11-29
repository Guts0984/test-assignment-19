import { createHmac, timingSafeEqual } from 'node:crypto';

export type Variant = 'original' | 'thumbnail';

export interface LinkClaims {
  readonly fileId: number;
  readonly variant: Variant;
  readonly userId: number;
  readonly sessionId: number;
  readonly expiresAt: number;
}

const mac = (secret: string, parts: readonly (string | number)[]): string =>
  createHmac('sha256', secret).update(parts.join('\n')).digest('base64url');

const same = (a: string, b: string): boolean => {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
};

const linkParts = (c: LinkClaims) => [
  'link',
  c.fileId,
  c.variant,
  c.userId,
  c.sessionId,
  c.expiresAt,
];

export const signLink = (secret: string, claims: LinkClaims): string =>
  mac(secret, linkParts(claims));

/** Signature and lifetime; the link dies at its expiry instant. */
export const isValidLink = (
  secret: string,
  claims: LinkClaims,
  signature: string,
  now: number,
): boolean => same(signature, signLink(secret, claims)) && now < claims.expiresAt;

/** The cookie that proves who is downloading: `userId.sessionId.signature`. */
export const fileCookie = (secret: string, userId: number, sessionId: number): string =>
  `${userId}.${sessionId}.${mac(secret, ['cookie', userId, sessionId])}`;

export const isFileCookie = (
  secret: string,
  cookie: string,
  userId: number,
  sessionId: number,
): boolean => same(cookie, fileCookie(secret, userId, sessionId));
