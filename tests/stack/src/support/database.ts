import { createDb, type Db } from '@messenger/db/client';
import { STATE_CHECKS } from '@messenger/db/state-checks';
import { expect } from 'vitest';
import { env } from '../config/env';

export const openDb = (): Db => createDb({ url: env.DATABASE_URL, poolSize: 5 });

/** The recount of all stored state; the feed is complete from the first event on. */
export const assertState = async (db: Db): Promise<void> => {
  await db.$queryRaw`SELECT sequence_changes()`;
  const first = await db.changeEvent.findFirst({ orderBy: { createdAt: 'asc' } });
  const baseline = (first?.createdAt ?? new Date()).toISOString();
  for (const { name, sql, sinceBaseline } of STATE_CHECKS) {
    const rows = await db.$queryRawUnsafe<unknown[]>(sql, ...(sinceBaseline ? [baseline] : []));
    expect(rows, name).toEqual([]);
  }
};
