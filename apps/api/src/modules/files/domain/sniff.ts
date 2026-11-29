export interface FileType {
  readonly mime: string;
  readonly kind: 'image' | 'file';
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  signature.every((byte, i) => bytes[offset + i] === byte);

const ascii = (text: string): number[] => Array.from(text).map((c) => c.charCodeAt(0));

const IMAGES: readonly (readonly [string, (bytes: Uint8Array) => boolean])[] = [
  ['image/png', (b) => startsWith(b, [0x89, ...ascii('PNG\r\n'), 0x1a, 0x0a])],
  ['image/jpeg', (b) => startsWith(b, [0xff, 0xd8, 0xff])],
  ['image/gif', (b) => startsWith(b, ascii('GIF87a')) || startsWith(b, ascii('GIF89a'))],
  ['image/webp', (b) => startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8)],
];

/**
 * The type comes from the content only. Everything that is not a known raster image,
 * including HTML and SVG, is an opaque download.
 */
export const sniff = (bytes: Uint8Array): FileType => {
  const image = IMAGES.find(([, matches]) => matches(bytes));
  return image
    ? { mime: image[0], kind: 'image' }
    : { mime: 'application/octet-stream', kind: 'file' };
};

/** A display name only: it never becomes part of a path or storage key. */
export const safeName = (name: string): string => {
  const base = name.split(/[/\\]/).pop() ?? '';
  const clean = base
    .replace(/[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069"<>:|?*]/gu, '')
    .replace(/^\.+/, '')
    .trim();
  return Array.from(clean).slice(0, 200).join('') || 'file';
};
