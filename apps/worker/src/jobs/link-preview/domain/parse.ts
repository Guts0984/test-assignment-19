export interface Preview {
  readonly url: string;
  readonly title: string;
  readonly description: string | null;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const decode = (text: string): string =>
  text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, name: string) => {
    if (!name.startsWith('#')) return ENTITIES[name.toLowerCase()] ?? whole;
    const hex = name[1]?.toLowerCase() === 'x';
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

const clean = (text: string | undefined, max: number): string | null => {
  if (text === undefined) return null;
  // Previews are plain text; anything the database cannot store is dropped.
  const plain = decode(text)
    .replace(/[\p{Cc}\p{Cs}\s]+/gu, ' ')
    .trim();
  return plain ? Array.from(plain).slice(0, max).join('') : null;
};

const attribute = (tag: string, name: string): string | undefined => {
  const found = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return found?.[2] ?? found?.[3];
};

const meta = (tags: readonly string[], key: string): string | undefined => {
  const tag = tags.find((t) => (attribute(t, 'property') ?? attribute(t, 'name')) === key);
  return tag ? attribute(tag, 'content') : undefined;
};

/** Title and description from a page; null when it has no title. */
export const parsePreview = (html: string, url: string): Preview | null => {
  // Quoted values may contain angle brackets. The alternatives cannot overlap.
  const tags = html.match(/<meta\b(?:[^<>"']|"[^"]{0,2000}"|'[^']{0,2000}'){0,200}>/gi) ?? [];
  const heading = /<title\b[^<>]{0,200}>([^<]{0,2000})/i.exec(html)?.[1];
  const title = clean(meta(tags, 'og:title') ?? heading, 200);
  if (!title) return null;
  const description = clean(meta(tags, 'og:description') ?? meta(tags, 'description'), 300);
  return { url, title, description };
};
