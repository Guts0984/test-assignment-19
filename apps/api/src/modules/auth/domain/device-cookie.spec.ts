import { describe, expect, it } from 'vitest';
import { knownDevice, signDevice } from './device-cookie';

describe('device cookie', () => {
  const cookie = signDevice('secret', 7n, 'nonce');

  it('is accepted for its own account only', () => {
    expect(knownDevice('secret', 7n, cookie)).toBe('nonce');
    expect(knownDevice('secret', 8n, cookie)).toBeNull();
    expect(knownDevice('other', 7n, cookie)).toBeNull();
  });

  it.each([undefined, '', '7', '7.nonce', '7.nonce.', cookie.replace('nonce', 'other')])(
    'refuses %j',
    (forged) => {
      expect(knownDevice('secret', 7n, forged)).toBeNull();
    },
  );
});
