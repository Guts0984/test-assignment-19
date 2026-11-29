import { Worker } from 'node:worker_threads';
import { hash } from '@node-rs/argon2';
import type { Client } from 'pg';
import { buildChats, type SeedChat } from './domain/chats';
import { DEMO_COUNT, PROFILES } from './domain/profile';
import { bulkClient } from './infra/load-messages';
import { copyRows } from './infra/copy';
import { secondaryIndexes } from './infra/indexes';
import type { StorageOptions } from '@messenger/storage/storage';
import { uploadPlaceholders } from './infra/storage';
import type { WorkerData } from './infra/worker-data';
import * as accounts from './rows/accounts';
import * as chatRowsOf from './rows/chats';

export interface SeedOptions {
  readonly databaseUrl: string;
  readonly profile: 'full' | 'small';
  readonly seed: number;
  readonly demoPassword: string;
  readonly pushTokenSecret: string;
  readonly storage: StorageOptions | null;
  readonly anchor: Date;
  readonly workers: number;
  /** The compiled `infra/load-worker.js`. */
  readonly workerScript: string;
  readonly log: (line: string) => void;
}

export type SeedResult = 'seeded' | 'skipped';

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
] as const;

/** Seeds only an empty database; an interrupted run is wiped and repeated. */
const claimDatabase = async (client: Client, options: SeedOptions): Promise<boolean> => {
  const runs = await client.query<{ done: boolean }>(
    'SELECT bool_or(completed_at IS NOT NULL) AS done FROM seed_runs HAVING count(*) > 0',
  );
  const previous = runs.rows[0];
  if (previous?.done === true) return false;
  if (previous === undefined) {
    const used = await client.query('SELECT 1 FROM users LIMIT 1');
    if (used.rowCount !== 0) return false;
  } else {
    await client.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
    await client.query('DELETE FROM seed_runs');
  }
  await client.query(
    'INSERT INTO seed_runs (profile, random_seed, started_at) VALUES ($1, $2, $3)',
    [options.profile, options.seed, options.anchor],
  );
  return true;
};

const directPeers = (chats: readonly SeedChat[]): ReadonlyMap<number, number[]> => {
  const peers = new Map<number, number[]>();
  for (const chat of chats) {
    const [low, high] = chat.members;
    if (chat.type !== 'direct' || low === undefined || high === undefined) continue;
    if (low <= DEMO_COUNT) peers.set(low, [...(peers.get(low) ?? []), high]);
  }
  return peers;
};

const loadAccountsAndChats = async (
  client: Client,
  options: SeedOptions,
  chats: readonly SeedChat[],
): Promise<void> => {
  const { anchor, seed } = options;
  const passwordHash = await hash(options.demoPassword);
  const profile = PROFILES[options.profile];
  const loads = [
    ['users', accounts.USER_COLUMNS, accounts.userRows(profile, passwordHash, anchor)],
    ['sessions', accounts.SESSION_COLUMNS, accounts.sessionRows(options.pushTokenSecret, anchor)],
    ['blocks', accounts.BLOCK_COLUMNS, accounts.blockRows(directPeers(chats), anchor)],
    ['chats', chatRowsOf.CHAT_COLUMNS, chatRowsOf.chatRows(chats, anchor)],
    ['memberships', chatRowsOf.MEMBERSHIP_COLUMNS, chatRowsOf.membershipRows(chats, seed, anchor)],
    ['membership_periods', chatRowsOf.PERIOD_COLUMNS, chatRowsOf.periodRows(chats, anchor)],
    ['chat_delivery', chatRowsOf.DELIVERY_COLUMNS, chatRowsOf.deliveryRows(chats)],
  ] as const;
  for (const [table, columns, rows] of loads) {
    await copyRows(client, table, columns, rows);
    options.log(`loaded ${table}`);
  }
};

const runThread = (script: string, data: WorkerData): Promise<void> =>
  new Promise((done, fail) => {
    const worker = new Worker(script, { workerData: data });
    let finished = false;
    worker.once('message', () => (finished = true));
    worker.once('error', fail);
    worker.once('exit', (code) => {
      if (finished && code === 0) done();
      else fail(new Error(`seed worker exited with code ${code}`));
    });
  });

const loadAllMessages = async (options: SeedOptions): Promise<void> => {
  const { databaseUrl, profile, seed, anchor, workers: parts } = options;
  await Promise.all(
    Array.from({ length: parts }, (_, part) =>
      runThread(options.workerScript, { databaseUrl, profile, seed, anchor, part, parts }),
    ),
  );
};

const finish = async (client: Client, options: SeedOptions): Promise<void> => {
  for (const table of ['users', 'chats', 'messages', 'files']) {
    await client.query(
      `SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT max(id) FROM ${table}))`,
    );
  }
  options.log('analysing');
  await client.query(`VACUUM (ANALYZE) ${TABLES.join(', ')}`);
  if (options.storage !== null) await uploadPlaceholders(options.storage);
  await client.query('UPDATE seed_runs SET completed_at = clock_timestamp()');
};

export const runSeed = async (options: SeedOptions): Promise<SeedResult> => {
  const client = await bulkClient(options.databaseUrl);
  try {
    // Only one seeder at a time.
    await client.query('SELECT pg_advisory_lock(727003)');
    if (!(await claimDatabase(client, options))) return 'skipped';
    const indexes = secondaryIndexes(TABLES);
    for (const index of indexes) await client.query(`DROP INDEX IF EXISTS ${index.name}`);
    const chats = buildChats(PROFILES[options.profile], options.seed);
    options.log(`planned ${chats.length} chats`);
    await loadAccountsAndChats(client, options, chats);
    await loadAllMessages(options);
    options.log('loaded messages');
    await client.query("SET maintenance_work_mem = '512MB'");
    await client.query('SET max_parallel_maintenance_workers = 4');
    for (const index of indexes) {
      await client.query(index.create);
      options.log(`built ${index.name}`);
    }
    await client.query(chatRowsOf.PIN_NEWEST, [options.anchor]);
    options.log('pinned');
    await finish(client, options);
    return 'seeded';
  } finally {
    await client.end();
  }
};
