import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { firstUrl, isBlank, parseMentions, searchQuery, snippetOf } from './text';

describe('search in scripts without spaces', () => {
  it('matches from any character, every word as a prefix', () => {
    expect(searchQuery('渋谷 駅')).toBe("'渋谷':* & '駅':*");
  });
});

describe('blank text', () => {
  it.each(['', '   ', '\n\t', '\u200B\u200B', ' \uFEFF\u2060 ', '\u202E'])(
    '%j is blank',
    (text) => {
      expect(isBlank(text)).toBe(true);
    },
  );

  it.each(['a', ' . ', '\u200Bx', '👍'])('%j is not blank', (text) => {
    expect(isBlank(text)).toBe(false);
  });
});

describe('mentions', () => {
  it('finds unique usernames and ignores emails and fragments', () => {
    const text = '@Ann_1 hi (@bob) mail me@example.com @@nope @ab @ann_1 x@carl';
    expect(parseMentions(text, 10)).toEqual(['ann_1', 'bob']);
  });

  it('caps the number of mentions', () => {
    expect(parseMentions('@aaa @bbb @ccc', 2)).toEqual(['aaa', 'bbb']);
  });
});

describe('links', () => {
  it.each([
    ['see https://example.com/a?b=1.', 'https://example.com/a?b=1'],
    ['(http://x.test/path)', 'http://x.test/path'],
    ['javascript:alert(1) ftp://x', null],
    ['no link', null],
    ['https://', null],
  ])('%j -> %j', (text, expected) => {
    expect(firstUrl(text)).toBe(expected);
  });
});

describe('search query', () => {
  it('requires every word and prefixes the last', () => {
    expect(searchQuery('Hello WOR')).toBe("'hello' & 'wor':*");
  });

  it('keeps words with combining marks whole and normalises accents', () => {
    expect(searchQuery('नमस्ते')).toBe("'नमस्ते':*");
    expect(searchQuery('cafe\u0301')).toBe("'caf\u00e9':*");
  });

  it.each([
    ['m² µm', "'m²' & 'µm':*"],
    ['時々、〇', "'時々':* & '〇':*"],
    ['1\uFE0F\u20E3 love', "'1' & 'love':*"],
    ['ΟΔΟΣ', "'οδοσ':*"],
    ['a\uD800b', "'a' & 'b':*"],
  ])('splits %j as the database does', (input, query) => {
    expect(searchQuery(input)).toBe(query);
  });

  it('never cuts a character in two', () => {
    const query = searchQuery(`a${'𝔸'.repeat(80)}`) ?? '';
    expect(query).not.toMatch(/\p{Surrogate}/u);
    expect(Array.from(query)).toHaveLength(64 + 4);
  });

  it('is null without any word', () => {
    expect(searchQuery(" & | ! :* ' ")).toBeNull();
  });

  it('never lets operators or quotes through', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (input) => {
        const query = searchQuery(input);
        if (query !== null)
          expect(query).toMatch(/^'[^\s'\\&|!:*()<>]+'(:\*)?( & '[^\s'\\&|!:*()<>]+'(:\*)?)*$/u);
      }),
      { numRuns: 500 },
    );
  });

  it('cuts snippets by characters, not code units', () => {
    expect(Array.from(snippetOf('😀'.repeat(500)))).toHaveLength(120);
  });
});
