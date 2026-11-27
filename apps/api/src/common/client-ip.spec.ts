import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip';

describe('clientIp', () => {
  const proxy = ['10.0.0.2'];

  it('ignores the header from an untrusted peer', () => {
    expect(clientIp('203.0.113.7', '198.51.100.1', proxy)).toBe('203.0.113.7');
    expect(clientIp('203.0.113.7', '10.0.0.2', [])).toBe('203.0.113.7');
  });

  it('takes the entry appended by the trusted proxy, not one the client sent', () => {
    expect(clientIp('10.0.0.2', 'spoofed, 198.51.100.1', proxy)).toBe('198.51.100.1');
    expect(clientIp('::ffff:10.0.0.2', '::ffff:198.51.100.1', proxy)).toBe('198.51.100.1');
  });

  it('falls back to the peer when the header is empty', () => {
    expect(clientIp('10.0.0.2', '', proxy)).toBe('10.0.0.2');
    expect(clientIp('10.0.0.2', undefined, proxy)).toBe('10.0.0.2');
  });
});
