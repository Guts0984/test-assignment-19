const TYPED = /(?<![a-z0-9_@.])@([a-z0-9_]{0,32})$/iu;

/** The username being typed at the end of the text, or null. */
export const typedMention = (text: string): string | null =>
  TYPED.exec(text)?.[1]?.toLowerCase() ?? null;

export const completeMention = (text: string, username: string): string =>
  text.replace(TYPED, `@${username} `);

export const suggestions = (
  names: readonly string[],
  typed: string,
  limit = 5,
): readonly string[] =>
  names.filter((name) => name.startsWith(typed) && name !== typed).slice(0, limit);

/** The next choice in a list that goes round, for the arrow keys. */
export const stepped = (active: number, step: 1 | -1, count: number): number =>
  count === 0 ? 0 : (active + step + count) % count;
