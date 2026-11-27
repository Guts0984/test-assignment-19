export type CopyValue = string | number | boolean | Date | null;

const escape = (text: string): string =>
  text.replace(/[\\\n\r\t]/g, (c) =>
    c === '\\' ? '\\\\' : c === '\n' ? '\\n' : c === '\r' ? '\\r' : '\\t',
  );

const field = (value: CopyValue): string => {
  if (value === null) return '\\N';
  if (typeof value === 'boolean') return value ? 't' : 'f';
  if (typeof value === 'number') return String(value);
  return value instanceof Date ? value.toISOString() : escape(value);
};

/** One line of the Postgres COPY text format. */
export const copyLine = (values: readonly CopyValue[]): string =>
  `${values.map(field).join('\t')}\n`;
