import { describe, expect, it } from 'vitest';
import { isSignedPush, SIGNATURE_TOLERANCE_MS, signPush } from './signature';

const secret = 's'.repeat(32);
const body = '{"a":1}';
const signed = (at: number) => ({
  signature: signPush(secret, String(at), body),
  timestamp: String(at),
});

describe('push signatures', () => {
  it('accept the signed body within the tolerance', () => {
    expect(isSignedPush(secret, signed(1000), body, 1000)).toBe(true);
    expect(isSignedPush(secret, signed(0), body, SIGNATURE_TOLERANCE_MS)).toBe(true);
    expect(isSignedPush(secret, signed(0), body, SIGNATURE_TOLERANCE_MS + 1)).toBe(false);
  });

  it.each([
    ['another body', signed(1000), '{"a":2}', secret],
    ['another secret', signed(1000), body, 't'.repeat(32)],
    ['a moved timestamp', { ...signed(1000), timestamp: '1001' }, body, secret],
    ['no signature', { timestamp: '1000' }, body, secret],
    ['no timestamp', { signature: signed(1000).signature }, body, secret],
    ['a junk timestamp', { ...signed(1000), timestamp: 'now' }, body, secret],
    ['a short signature', { signature: 'ab', timestamp: '1000' }, body, secret],
  ])('refuse %s', (_name, headers, text, key) => {
    expect(isSignedPush(key, headers, text, 1000)).toBe(false);
  });
});
