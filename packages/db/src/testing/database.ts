import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from 'pg';

const migrationsDir = resolve(__dirname, '../../prisma/migrations');

const migrationSql = (): readonly string[] =>
  readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => readFileSync(join(migrationsDir, name, 'migration.sql'), 'utf8'));

const withDatabase = (url: string, database: string): string => {
  const next = new URL(url);
  next.pathname = `/${database}`;
  return next.toString();
};

const query = async (url: string, statements: readonly string[]): Promise<void> => {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
};

/** Builds the migrated template once; the name changes whenever a migration changes. */
const ensureTemplate = async (serverUrl: string): Promise<string> => {
  const sql = migrationSql();
  const digest = createHash('sha256').update(sql.join('\n')).digest('hex').slice(0, 12);
  const name = `test_template_${digest}`;
  const admin = new Client({ connectionString: withDatabase(serverUrl, 'postgres') });
  await admin.connect();
  try {
    await admin.query('SELECT pg_advisory_lock(727002)');
    const ready = await admin.query(
      'SELECT 1 FROM pg_database WHERE datname = $1 AND datistemplate',
      [name],
    );
    if (ready.rowCount === 0) {
      await admin.query(`DROP DATABASE IF EXISTS ${name}`);
      await admin.query(`CREATE DATABASE ${name}`);
      await query(withDatabase(serverUrl, name), sql);
      await admin.query(`ALTER DATABASE ${name} IS_TEMPLATE true`);
    }
  } finally {
    await admin.end();
  }
  return name;
};

export interface TestDatabase {
  readonly url: string;
  readonly drop: () => Promise<void>;
}

/** A private, migrated database, so test files can run in parallel. */
export const createTestDatabase = async (serverUrl: string): Promise<TestDatabase> => {
  const template = await ensureTemplate(serverUrl);
  const name = `test_${randomBytes(8).toString('hex')}`;
  const admin = withDatabase(serverUrl, 'postgres');
  await query(admin, [`CREATE DATABASE ${name} TEMPLATE ${template}`]);
  return {
    url: withDatabase(serverUrl, name),
    drop: () => query(admin, [`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`]),
  };
};
