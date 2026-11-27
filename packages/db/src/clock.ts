import { createClock, createTestClock, type Clock } from '@messenger/shared/clock/clock';
import type { Db } from './client';

const wall = (): Date => new Date();

/** The process clock. In test mode api and worker share the setting stored in Postgres. */
export const createAppClock = (db: Db, mode: 'system' | 'test'): Clock => {
  if (mode === 'system') return createClock(wall);
  return createTestClock(async () => {
    const row = await db.testClock.findUniqueOrThrow({ where: { id: 1 } });
    return { frozenAt: row.frozenAt, offsetMs: Number(row.offsetMs) };
  }, wall);
};
