import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { safeName, sniff } from './sniff';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('sniff', () => {
  it.each([
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1], 'image/png'],
    [[0xff, 0xd8, 0xff, 0xe0], 'image/jpeg'],
    [[...bytes('GIF89a..')], 'image/gif'],
    [[...bytes('RIFF....WEBPVP8 ')], 'image/webp'],
  ])('recognises %j', (input, mime) => {
    expect(sniff(Uint8Array.from(input))).toEqual({ mime, kind: 'image' });
  });

  it.each(['<html><script>', '<svg xmlns=', '<?xml', 'RIFF....WAVE', '\x89PN', ''])(
    'treats %j as an opaque file',
    (text) => {
      expect(sniff(bytes(text))).toEqual({ mime: 'application/octet-stream', kind: 'file' });
    },
  );
});

describe('safeName', () => {
  it.each([
    ['../../etc/passwd', 'passwd'],
    ['..\\..\\windows\\system.ini', 'system.ini'],
    ['.htaccess', 'htaccess'],
    ['a\r\nSet-Cookie: x.txt', 'aSet-Cookie x.txt'],
    ['gpj.\u202Eexe', 'gpj.exe'],
    ['////', 'file'],
    ['звіт.pdf', 'звіт.pdf'],
  ])('%j -> %j', (input, expected) => {
    expect(safeName(input)).toBe(expected);
  });

  it('never yields a separator, control character or empty name', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (input) => {
        const name = safeName(input);
        expect(name).not.toMatch(/[/\\\p{Cc}]/u);
        expect(name.length).toBeGreaterThan(0);
        expect(Array.from(name).length).toBeLessThanOrEqual(200);
      }),
    );
  });
});
