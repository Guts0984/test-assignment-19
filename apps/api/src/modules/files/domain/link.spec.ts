import { describe, expect, it } from 'vitest';
import { fileCookie, isFileCookie, isValidLink, signLink, type LinkClaims } from './link';

const secret = 's'.repeat(32);
const claims: LinkClaims = {
  fileId: 7,
  variant: 'original',
  userId: 3,
  sessionId: 9,
  expiresAt: 1000,
};
const signature = signLink(secret, claims);

describe('file links', () => {
  it('work until the expiry instant', () => {
    expect(isValidLink(secret, claims, signature, 999)).toBe(true);
    expect(isValidLink(secret, claims, signature, 1000)).toBe(false);
  });

  it.each([
    { fileId: 8 },
    { variant: 'thumbnail' as const },
    { userId: 4 },
    { sessionId: 10 },
    { expiresAt: 2000 },
  ])('are bound to %o', (change) => {
    expect(isValidLink(secret, { ...claims, ...change }, signature, 0)).toBe(false);
  });

  it('reject a truncated or foreign signature', () => {
    expect(isValidLink(secret, claims, signature.slice(1), 0)).toBe(false);
    expect(isValidLink(secret, claims, signLink('t'.repeat(32), claims), 0)).toBe(false);
  });

  it('bind the cookie to one user and session', () => {
    const cookie = fileCookie(secret, 3, 9);
    expect(isFileCookie(secret, cookie, 3, 9)).toBe(true);
    expect(isFileCookie(secret, cookie, 4, 9)).toBe(false);
    expect(isFileCookie(secret, cookie, 3, 8)).toBe(false);
    expect(isFileCookie(secret, '', 3, 9)).toBe(false);
  });
});
