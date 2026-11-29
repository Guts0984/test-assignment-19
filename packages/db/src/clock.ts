import { createClock, createTestClock, type Clock } from '@messenger/shared/clock/clock';
import { createDb } from './client';

const wall = (): Date => new Date();

/**
 * The process clock. In test mode api and worker share the setting stored in Postgres,
 * read over connections of its own: code asks the time while holding a transaction,
 * and must never wait for a pool that those transactions have filled.
 */
export const createAppClock = (url: string, mode: 'system' | 'test'): Clock => {
  if (mode === 'system') return createClock(wall);
  const db = createDb({ url, poolSize: 3 });
  return createTestClock(async () => {
    const row = await db.testClock.findUniqueOrThrow({ where: { id: 1 } });
    return { frozenAt: row.frozenAt, offsetMs: Number(row.offsetMs) };
  }, wall);
};
