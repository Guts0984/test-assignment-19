import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface Index {
  readonly name: string;
  readonly create: string;
}

/** Secondary indexes of the loaded tables, read from the migrations that define them. */
export const secondaryIndexes = (tables: readonly string[]): readonly Index[] => {
  const root = join(dirname(require.resolve('@messenger/db/client')), '../prisma/migrations');
  const found = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .flatMap((name) => [
      ...readFileSync(join(root, name, 'migration.sql'), 'utf8').matchAll(
        /CREATE (?:UNIQUE )?INDEX (\w+) ON (\w+)[^;]*;/g,
      ),
    ])
    .filter((match) => tables.includes(match[2] ?? ''))
    .map((match) => ({ name: match[1] ?? '', create: match[0] }));
  // A later migration may define an index again: the last definition is the valid one.
  return [...new Map(found.map((index) => [index.name, index])).values()];
};
