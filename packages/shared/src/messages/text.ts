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

const TERM = /[\p{L}\p{N}]+/gu;

/**
 * A `tsquery` for user input: every word required, the last one as a prefix. Only
 * letters and digits survive, so query syntax in the input has no effect.
 */
export const searchQuery = (input: string): string | null => {
  const terms = (input.toLowerCase().match(TERM) ?? []).slice(0, 10).map((t) => t.slice(0, 64));
  if (terms.length === 0) return null;
  return terms.map((term, i) => `'${term}'${i === terms.length - 1 ? ':*' : ''}`).join(' & ');
};
