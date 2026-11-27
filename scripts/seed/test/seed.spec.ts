import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createTestDatabase, type TestDatabase } from '@messenger/db/testing/database';
import { Client } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { childEnv, env } from '../src/config/env';
import { PROFILES } from '../src/domain/profile';
import { runSeed, type SeedOptions } from '../src/run-seed';
import { runChecks, seedChecks } from '../src/verify/checks';

const databases: TestDatabase[] = [];
afterAll(async () => {
  await Promise.all(databases.map((database) => database.drop()));
});

const database = async (): Promise<string> => {
  const created = await createTestDatabase(env.DATABASE_URL);
  databases.push(created);
  return created.url;
};

const connected = async <T>(url: string, work: (client: Client) => Promise<T>): Promise<T> => {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
};

const options = (databaseUrl: string, extra: Partial<SeedOptions> = {}): SeedOptions => ({
  databaseUrl,
  profile: 'small',
  seed: 42,
  demoPassword: env.SEED_DEMO_PASSWORD,
  pushTokenSecret: env.PUSH_TOKEN_SECRET,
  storage: null,
  anchor: new Date('2026-06-01T00:00:00Z'),
  workers: 1,
  workerScript: resolve(__dirname, '../dist/infra/load-worker.js'),
  log: () => undefined,
  ...extra,
});

const TABLES = [
  'users',
  'sessions',
  'blocks',
  'chats',
  'memberships',
  'membership_periods',
  'chat_delivery',
  'pins',
  'messages',
  'files',
  'attachments',
  'reactions',
  'mentions',
];

/** Content digest of every seeded table, ignoring the salted password hash. */
const digest = (url: string) =>
  connected(url, async (client) => {
    const result: Record<string, string> = {};
    for (const table of TABLES) {
      // Surrogate ids of these two depend on load order only.
      const drop =
        table === 'users' ? "- 'password_hash'" : table === 'membership_periods' ? "- 'id'" : '';
      const rows = await client.query<{ digest: string }>(`
        SELECT md5(string_agg(line, '' ORDER BY line)) AS digest
        FROM (SELECT (to_jsonb(t) ${drop})::text AS line FROM ${table} t) rows`);
      result[table] = rows.rows[0]?.digest ?? '';
    }
    return result;
  });

const failures = (url: string) =>
  connected(url, async (client) =>
    (await runChecks(client, seedChecks(PROFILES.small))).filter((r) => !r.passed),
  );

describe('seed', () => {
  it('runs as the compose service does, in parallel threads, and passes every check', async () => {
    const url = await database();
    const run = spawnSync(process.execPath, [resolve(__dirname, '../dist/main.js')], {
      env: { ...childEnv, DATABASE_URL: url, SEED_PROFILE: 'small' },
      encoding: 'utf8',
    });
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('seeded');
    expect(await failures(url)).toEqual([]);
  });

  it('is deterministic across thread counts, and the checks catch damage', async () => {
    const [one, four, other] = [await database(), await database(), await database()];
    await runSeed(options(one));
    await runSeed(options(four, { workers: 4 }));
    await runSeed(options(other, { seed: 43 }));
    const reference = await digest(one);
    expect(await digest(four)).toEqual(reference);
    expect((await digest(other))['messages']).not.toBe(reference['messages']);

    await connected(one, (client) =>
      client.query('DELETE FROM messages WHERE chat_id = 1 AND seq = 5'),
    );
    const names = (await failures(one)).map((r) => r.name);
    expect(names).toContain('chats whose seqs are not 1..last_seq');
    expect(names).toContain('big group messages');
  });

  it('skips a seeded database and repeats an interrupted run', async () => {
    const url = await database();
    expect(await runSeed(options(url))).toBe('seeded');
    const reference = await digest(url);
    expect(await runSeed(options(url, { seed: 99 }))).toBe('skipped');
    expect(await digest(url)).toEqual(reference);

    await connected(url, async (client) => {
      await client.query('UPDATE seed_runs SET completed_at = NULL');
      await client.query('DELETE FROM messages WHERE seq > 2');
      await client.query('DROP INDEX messages_search');
    });
    expect(await runSeed(options(url))).toBe('seeded');
    expect(await digest(url)).toEqual(reference);
    const index = await connected(url, (client) =>
      client.query("SELECT 1 FROM pg_indexes WHERE indexname = 'messages_search'"),
    );
    expect(index.rowCount).toBe(1);
  });

  it('never touches a database that already has users but was not seeded', async () => {
    const url = await database();
    await connected(url, (client) =>
      client.query(`INSERT INTO users (email, username, password_hash, created_at)
                    VALUES ('a@b.test', 'someone', 'x', now())`),
    );
    expect(await runSeed(options(url))).toBe('skipped');
    const count = await connected(url, (client) =>
      client.query('SELECT count(*)::int AS n FROM users'),
    );
    expect(count.rows).toEqual([{ n: 1 }]);
  });
});
