import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parsePreview } from './parse';

const url = 'https://x.test/';

describe('preview parsing', () => {
  it('prefers Open Graph and decodes entities', () => {
    const html = `<title>Plain</title><meta property="og:title" content="A &amp; B &#128512;">
      <meta name="description" content='Some "text"'>`;
    expect(parsePreview(html, url)).toEqual({ url, title: 'A & B 😀', description: 'Some "text"' });
  });

  it('reads attribute values that contain angle brackets, in linear time', () => {
    const html = `<meta name="description" content="a <b> c"><title>t</title>`;
    expect(parsePreview(html, url)?.description).toBe('a <b> c');
    const hostile = `<meta ${'"'.repeat(50_000)}${'x'.repeat(50_000)}`;
    const started = performance.now();
    parsePreview(hostile, url);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('returns nothing without a title', () => {
    expect(parsePreview('<p>hi</p>', url)).toBeNull();
    expect(parsePreview('<title>   </title>', url)).toBeNull();
  });

  it('keeps markup as text and caps lengths', () => {
    const html = `<meta property="og:title" content="&lt;script&gt;${'x'.repeat(500)}">`;
    const preview = parsePreview(html, url);
    expect(preview?.title.startsWith('<script>')).toBe(true);
    expect(Array.from(preview?.title ?? '')).toHaveLength(200);
  });

  it('never yields unstorable text, whatever the page holds', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (noise) => {
        const preview = parsePreview(
          `<title>t ${noise.replace(/</g, '')} &#0; &#xd800;</title>`,
          url,
        );
        expect(preview?.title ?? '').not.toMatch(/[\p{Cc}\p{Cs}]/u);
      }),
    );
  });
});
