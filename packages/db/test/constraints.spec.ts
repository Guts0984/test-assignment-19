import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { createTestDatabase } from '../src/testing/database';
import { env } from '../src/config/env';
import { createDb } from '../src/client';
import { addGroup, addMember, addUser, messageData, useTestDb } from './setup';

const { db } = useTestDb();
const now = new Date('2026-01-01T00:00:00Z');

/** Resolves to the violated constraint, as Postgres or Prisma names it. */
const violation = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
  } catch (error) {
    return error instanceof Prisma.PrismaClientKnownRequestError
      ? `${error.message} ${JSON.stringify(error.meta)}`
      : String(error);
  }
  throw new Error('expected a constraint violation');
};

describe('message constraints', () => {
  it('rejects a second message with the same seq in a chat', async () => {
    const [chat, user] = [await addGroup(db()), await addUser(db())];
    await db().message.create({ data: messageData(chat, 1, user) });
    const error = await violation(db().message.create({ data: messageData(chat, 1, user) }));
    expect(error).toMatch(/chat_id.*seq/);
  });

  it('rejects a reused client id, even in another chat', async () => {
    const [first, second, user] = [await addGroup(db()), await addGroup(db()), await addUser(db())];
    const clientMsgId = crypto.randomUUID();
    await db().message.create({ data: messageData(first, 1, user, { clientMsgId }) });
    for (const [chat, seq] of [
      [first, 2],
      [second, 1],
    ] as const) {
      const copy = db().message.create({ data: messageData(chat, seq, user, { clientMsgId }) });
      expect(await violation(copy)).toMatch(/sender_id.*client_msg_id/);
    }
  });

  it('lets two senders use the same client id', async () => {
    const chat = await addGroup(db());
    const clientMsgId = crypto.randomUUID();
    for (const seq of [1, 2]) {
      const sender = await addUser(db());
      await db().message.create({ data: messageData(chat, seq, sender, { clientMsgId }) });
    }
  });

  it('refuses a deleted message that still has text', async () => {
    const [chat, user] = [await addGroup(db()), await addUser(db())];
    const data = messageData(chat, 1, user, { state: 'deleted', deletedAt: now });
    expect(await violation(db().message.create({ data }))).toContain('messages_deleted_is_erased');
    await db().message.create({ data: { ...data, text: null } });
  });

  it('indexes text for search', async () => {
    const [chat, user] = [await addGroup(db()), await addUser(db())];
    await db().message.create({ data: messageData(chat, 1, user, { text: 'Hello World' }) });
    const hits = await db().$queryRaw<unknown[]>`
      SELECT seq FROM messages WHERE chat_id = ${chat} AND tsv @@ to_tsquery('simple', 'worl:*')`;
    expect(hits).toHaveLength(1);
  });
});

describe('chat constraints', () => {
  it('allows one owner per group, counting only current members', async () => {
    const [chat, first, second] = [await addGroup(db()), await addUser(db()), await addUser(db())];
    await addMember(db(), chat, first, { role: 'owner' });
    expect(await violation(addMember(db(), chat, second, { role: 'owner' }))).toMatch(/chat_id/);
    await db().membership.update({
      where: { chatId_userId: { chatId: chat, userId: first } },
      data: { removedAt: now, removedSeq: 0 },
    });
    await addMember(db(), chat, second, { role: 'owner' });
  });

  it('allows one direct chat per pair, stored in one order', async () => {
    const [low, high] = [await addUser(db()), await addUser(db())];
    const direct = { type: 'direct', dmUserLow: low, dmUserHigh: high, createdAt: now };
    await db().chat.create({ data: direct });
    expect(await violation(db().chat.create({ data: direct }))).toMatch(/dm_user/);
    const reversed = { ...direct, dmUserLow: high, dmUserHigh: low };
    expect(await violation(db().chat.create({ data: reversed }))).toContain('chats_shape');
  });

  it('keeps invite uses within the limit', async () => {
    const [chat, user] = [await addGroup(db()), await addUser(db())];
    const invite = await db().invite.create({
      data: {
        chatId: chat,
        creatorId: user,
        tokenHash: Buffer.from('t'),
        maxUses: 1,
        expiresAt: now,
        createdAt: now,
      },
    });
    const use = () =>
      db().invite.update({ where: { id: invite.id }, data: { uses: { increment: 1 } } });
    await use();
    expect(await violation(use())).toContain('invites_uses_within_limit');
  });

  it('rejects malformed usernames and mixed-case emails', async () => {
    const user = (username: string, email: string) =>
      db().user.create({ data: { username, email, passwordHash: 'x', createdAt: now } });
    expect(await violation(user('Bad Name', 'a@x.test'))).toContain('users_username_format');
    expect(await violation(user('good_name', 'A@x.test'))).toContain('users_email_lowercase');
  });
});

describe('push constraints', () => {
  const setup = async () => {
    const [chat, user] = [await addGroup(db()), await addUser(db())];
    const session = await db().session.create({
      data: { userId: user, userAgent: 'x', ip: '::1', createdAt: now, lastActiveAt: now },
    });
    const message = await db().message.create({ data: messageData(chat, 1, user) });
    const batch = (windowStart: Date, status = 'open') =>
      db().pushBatch.create({
        data: { sessionId: session.id, chatId: chat, windowStart, deliverAfter: now, status },
      });
    return { session, message, batch };
  };

  it('allows one batch per device, chat and window, and one open batch', async () => {
    const { batch } = await setup();
    await batch(now);
    expect(await violation(batch(now, 'sent'))).toMatch(/session_id/);
    expect(await violation(batch(new Date(now.getTime() + 5000)))).toMatch(/session_id/);
  });

  it('puts a message into at most one push per device', async () => {
    const { session, message, batch } = await setup();
    const first = await batch(now, 'sent');
    const second = await batch(new Date(now.getTime() + 5000));
    const item = (batchId: bigint) =>
      db().pushBatchItem.create({
        data: { batchId, sessionId: session.id, messageId: message.id, mention: false },
      });
    await item(first.id);
    expect(await violation(item(second.id))).toMatch(/session_id.*message_id/);
  });
});

describe('schema', () => {
  it('has exactly the columns the Prisma models declare', async () => {
    const columns = await db().$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`;
    const actual = columns.map((c) => `${c.table_name}.${c.column_name}`).sort();
    const declared = Prisma.dmmf.datamodel.models.flatMap((model) =>
      model.fields.map((field) => `${String(model.dbName)}.${field.dbName ?? field.name}`),
    );
    // Prisma leaves Unsupported columns out of the client metadata.
    expect([...declared, 'messages.tsv'].sort()).toEqual(actual);
  });

  it('is applied by `prisma migrate deploy` on an empty database', async () => {
    const target = await createTestDatabase(env.DATABASE_URL);
    const empty = new URL(target.url);
    const client = createDb({ url: target.url, poolSize: 1 });
    try {
      await client.$executeRawUnsafe('DROP SCHEMA public CASCADE');
      await client.$executeRawUnsafe('CREATE SCHEMA public');
      execFileSync(
        resolve(__dirname, '../node_modules/.bin/prisma'),
        ['migrate', 'deploy', '--schema', resolve(__dirname, '../prisma/schema.prisma')],
        {
          env: {
            PATH: `${resolve(process.execPath, '..')}:/usr/bin:/bin`,
            DATABASE_URL: empty.toString(),
          },
        },
      );
      expect(await client.feedHead.count()).toBe(1);
    } finally {
      await client.$disconnect();
      await target.drop();
    }
  });
});
