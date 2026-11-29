/** Only web links become clickable; everything else stays text. */
export const safeHref = (raw: string): string | null => {
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
};

export type TextPart =
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'link'; readonly value: string; readonly href: string }
  | { readonly kind: 'mention'; readonly value: string };

const TOKEN = /(https?:\/\/[^\s<>"'`]+)|(?<![a-z0-9_@.])(@[a-z0-9_]{3,32})(?![a-z0-9_])/giu;

/** Splits message text into plain text, links and mentions, losing nothing. */
export const textParts = (text: string): readonly TextPart[] => {
  const parts: TextPart[] = [];
  let end = 0;
  const plain = (until: number) => {
    if (until > end) parts.push({ kind: 'text', value: text.slice(end, until) });
  };
  for (const match of text.matchAll(TOKEN)) {
    const [whole, link, mention] = match;
    const value = link ? whole.replace(/[.,;:!?)\]}]+$/u, '') : whole;
    const href = link ? safeHref(value) : null;
    if (link && !href) continue;
    plain(match.index);
    if (href) parts.push({ kind: 'link', value, href });
    else if (mention) parts.push({ kind: 'mention', value });
    end = match.index + value.length;
  }
  plain(text.length);
  return parts;
};
