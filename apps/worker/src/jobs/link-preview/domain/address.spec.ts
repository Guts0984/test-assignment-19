import { describe, expect, it } from 'vitest';
import { isPublicAddress, previewTarget } from './address';

describe('address classification', () => {
  it.each([
    '127.0.0.1',
    '127.255.0.9',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '192.0.2.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    'ff02::1',
    'not-an-ip',
  ])('%s is not public', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['93.184.216.34', '1.1.1.1', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])(
    '%s is public',
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );
});

describe('preview targets', () => {
  it.each([
    'ftp://example.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'http://user@example.com/',
    'http://example.com:6379/',
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://[::1]/',
    'http://[::ffff:169.254.169.254]/',
    'https://169.254.169.254/latest',
    'nonsense',
  ])('refuses %s', (url) => {
    expect(previewTarget(url, [])).toBeNull();
  });

  it('accepts public names and addresses, and the test allowlist', () => {
    expect(previewTarget('https://example.com/a', [])?.literal).toBeNull();
    expect(previewTarget('http://1.1.1.1/', [])?.literal).toBe('1.1.1.1');
    expect(previewTarget('http://127.0.0.1:8123/', ['127.0.0.1:8123'])).not.toBeNull();
    expect(previewTarget('http://127.0.0.1:9/', ['127.0.0.1:8123'])).toBeNull();
  });
});
