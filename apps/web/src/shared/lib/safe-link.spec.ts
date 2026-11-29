import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { safeHref, textParts } from './safe-link';

describe('safe links', () => {
  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    ' data:text/html,x',
    'vbscript:x',
    'file:///etc/passwd',
    'not a url',
    '//evil.example',
  ])('refuses %j', (raw) => {
    expect(safeHref(raw)).toBeNull();
  });

  it('keeps web links', () => {
    expect(safeHref('https://example.com/a b')).toBe('https://example.com/a%20b');
  });

  it('splits links and mentions out of text', () => {
    expect(textParts('hi @bob see https://x.test/a. ok')).toEqual([
      { kind: 'text', value: 'hi ' },
      { kind: 'mention', value: '@bob' },
      { kind: 'text', value: ' see ' },
      { kind: 'link', value: 'https://x.test/a', href: 'https://x.test/a' },
      { kind: 'text', value: '. ok' },
    ]);
  });

  it('never loses or invents characters, and only links to the web', () => {
    const piece = fc.constantFrom(
      'a',
      ' ',
      '@bob',
      'http://',
      'https://x.y',
      '.',
      '<script>',
      'javascript:',
    );
    fc.assert(
      fc.property(fc.array(piece), (pieces) => {
        const text = pieces.join('');
        const parts = textParts(text);
        expect(parts.map((p) => p.value).join('')).toBe(text);
        for (const part of parts) {
          if (part.kind === 'link') expect(part.href).toMatch(/^https?:\/\//);
        }
      }),
      { numRuns: 500 },
    );
  });
});
