import { Client } from 'pg';
import type { SeedChat } from '../domain/chats';
import type { CopyValue } from '../domain/copy-format';
import { chatMessages } from '../domain/messages';
import { MESSAGE_TABLES } from '../rows/messages';
import { copyRows } from './copy';

export interface MessageJob {
  readonly databaseUrl: string;
  readonly seed: number;
  readonly anchor: Date;
}

/** A connection for bulk loading: foreign key triggers off, commits not awaited. */
export const bulkClient = async (databaseUrl: string): Promise<Client> => {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query("SET session_replication_role = 'replica'");
  await client.query('SET synchronous_commit = off');
  return client;
};

/**
 * Streams messages in one pass and buffers the far smaller dependent rows, which are
 * copied afterwards.
 */
export const loadMessages = async (job: MessageJob, chats: readonly SeedChat[]): Promise<void> => {
  const [primary, ...dependents] = MESSAGE_TABLES;
  if (primary === undefined) return;
  const buffers = dependents.map((): (readonly CopyValue[])[] => []);
  function* rows() {
    for (const chat of chats) {
      for (const message of chatMessages(chat, job.seed, job.anchor)) {
        dependents.forEach((table, i) => buffers[i]?.push(...table.rows(message)));
        yield* primary?.rows(message) ?? [];
      }
    }
  }
  const client = await bulkClient(job.databaseUrl);
  try {
    await client.query('BEGIN');
    await copyRows(client, primary.table, primary.columns, rows());
    for (const [i, table] of dependents.entries()) {
      await copyRows(client, table.table, table.columns, buffers[i] ?? []);
    }
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
};
