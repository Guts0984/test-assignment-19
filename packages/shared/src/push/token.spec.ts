import { describe, expect, it } from 'vitest';
import { isIssuedPushToken, issuePushToken } from './token';

const secret = 'k'.repeat(32);

describe('push tokens', () => {
  const token = issuePushToken(secret, 'device-1');

  it('accepts an issued token', () => {
    expect(isIssuedPushToken(secret, token)).toBe(true);
  });

  it.each([
    ['other secret', issuePushToken('j'.repeat(32), 'device-1')],
    ['changed id', token.replace('device-1', 'device-2')],
    ['truncated', token.slice(0, -1)],
    ['extra part', `${token}.x`],
    ['no signature', 'pt1.device-1.'],
    ['garbage', 'hello'],
    ['empty', ''],
  ])('rejects: %s', (_name, forged) => {
    expect(isIssuedPushToken(secret, forged)).toBe(false);
  });
});
