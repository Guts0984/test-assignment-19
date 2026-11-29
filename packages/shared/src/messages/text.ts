export const REACTIONS = ['👍', '👎', '❤️', '😂', '😮', '😢', '🎉', '🔥'] as const;
export type Reaction = (typeof REACTIONS)[number];

/* eslint-disable no-misleading-character-class -- each code point is listed on purpose */
const INVISIBLE =
  /[\s\u00AD\u034F\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu;
/* eslint-enable no-misleading-character-class */

/** True when nothing would be visible: whitespace and zero-width characters only. */
export const isBlank = (text: string): boolean => text.replace(INVISIBLE, '') === '';

const MENTION = /(?<![a-z0-9_@.])@([a-z0-9_]{3,32})(?![a-z0-9_])/giu;

/** Mentioned usernames, lowercased and unique, in order of appearance. */
export const parseMentions = (text: string, limit: number): readonly string[] =>
  [...new Set([...text.matchAll(MENTION)].map((match) => (match[1] ?? '').toLowerCase()))].slice(
    0,
    limit,
  );

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/iu;

/** The first web link of a message: the one that gets a preview. */
export const firstUrl = (text: string): string | null => {
  const found = URL_PATTERN.exec(text)?.[0].replace(/[.,;:!?)\]}]+$/u, '');
  return found && URL.canParse(found) ? found : null;
};

const SNIPPET_LENGTH = 120;
export const snippetOf = (text: string): string =>
  Array.from(text).slice(0, SNIPPET_LENGTH).join('');

/**
 * What separates words. Must stay the list in `search_vector` (migration
 * `0006_cjk_and_retention`), or stored words stop being found; what Postgres cannot store is
 * added. Combining marks are parts of words, as most Indic scripts need.
 */
const SEPARATORS = [
  String.raw`\u0001-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u00A9\u00AB-\u00B1\u00B4\u00B6-\u00B8`,
  String.raw`\u00BB\u00BF\u00D7\u00F7\u037E\u0387\u055A-\u055F\u0589\u05BE\u060C\u061B\u061F`,
  String.raw`\u0964\u0965\u0E4F\u1680\u2000-\u2BFF\u2E00-\u2E7F\u3000-\u3004\u3008-\u3020`,
  String.raw`\u302A-\u3030\u3036\u3037\u303D-\u303F\uFE00-\uFE6F\uFEFF\uFF00-\uFF0F\uFF1A-\uFF20`,
  String.raw`\uFF3B-\uFF40\uFF5B-\uFF65`,
  String.raw`\u{1F000}-\u{1FAFF}`,
  String.raw`\u0000\uD800-\uDFFF`,
].join('');
// eslint-disable-next-line no-misleading-character-class -- code point ranges on purpose
const SEPARATOR = new RegExp(`[${SEPARATORS}]+`, 'u');
const TERM_LENGTH = 64;
/** Written without spaces: stored as every ending of a run, 16 characters at most. */
const CJK =
  /[\u3005-\u3007\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\u{20000}-\u{3FFFF}]/u;
const CJK_LENGTH = 16;

/**
 * A `tsquery` for user input: every word required, the last one as a prefix. Words are
 * split and normalised as the database indexes them (`search_vector`). No ASCII
 * punctuation survives, so query syntax in the input has no effect.
 */
export const searchQuery = (input: string): string | null => {
  const folded = input.normalize('NFC').toLowerCase().replaceAll('ς', 'σ');
  const words = folded.split(SEPARATOR).filter((word) => word !== '');
  const terms = words.slice(0, 10).map((word) => ({
    cjk: CJK.test(word),
    // Cut by code points: cutting by code units could split a character in two.
    text: Array.from(word)
      .slice(0, CJK.test(word) ? CJK_LENGTH : TERM_LENGTH)
      .join(''),
  }));
  if (terms.length === 0) return null;
  return terms
    .map(({ text, cjk }, i) => `'${text}'${cjk || i === terms.length - 1 ? ':*' : ''}`)
    .join(' & ');
};
