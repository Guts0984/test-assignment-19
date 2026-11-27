import { afterAll, beforeAll } from 'vitest';
import { createDb, type Db } from '../src/client';
import { env } from '../src/config/env';
import { createTestDatabase, type TestDatabase } from '../src/testing/database';

/** One private database per test file. */
export const useTestDb = (): { readonly db: () => Db; readonly url: () => string } => {
  let database: TestDatabase | undefined;
  let db: Db | undefined;
  beforeAll(async () => {
    database = await createTestDatabase(env.DATABASE_URL);
    db = createDb({ url: database.url, poolSize: 20 });
  });
  afterAll(async () => {
    await db?.$disconnect();
    await database?.drop();
  });
  const required = <T>(value: T | undefined): T => {
    if (value === undefined) throw new Error('test database is not ready');
    return value;
  };
  return { db: () => required(db), url: () => required(database).url };
};

const now = new Date('2026-01-01T00:00:00Z');
let counter = 0;
const next = (): number => (counter += 1);

export const addUser = async (db: Db): Promise<bigint> => {
  const n = next();
  const user = await db.user.create({
    data: { email: `u${n}@x.test`, username: `user_${n}`, passwordHash: 'x', createdAt: now },
  });
  return user.id;
};

export const addGroup = async (db: Db, lastSeq = 0): Promise<bigint> => {
  const chat = await db.chat.create({
    data: { type: 'group', title: 'g', lastSeq, createdAt: now },
  });
  return chat.id;
};

export const addMember = async (
  db: Db,
  chatId: bigint,
  userId: bigint,
  extra: { role?: string; readUpTo?: number; historyFromSeq?: number } = {},
): Promise<void> => {
  await db.membership.create({
    data: {
      chatId,
      userId,
      role: 'member',
      joinedSeq: 0,
      historyFromSeq: 0,
      joinedAt: now,
      ...extra,
    },
  });
};

export const messageData = (
  chatId: bigint,
  seq: number,
  senderId: bigint,
  extra: { clientMsgId?: string; state?: string; text?: string | null; deletedAt?: Date } = {},
) => ({
  chatId,
  seq,
  senderId,
  clientMsgId: crypto.randomUUID(),
  text: 'hello',
  createdAt: now,
  ...extra,
});
