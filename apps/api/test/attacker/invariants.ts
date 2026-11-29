import { STATE_CHECKS } from '@messenger/db/state-checks';
import { expect } from 'vitest';
import { createAccessTokens } from '../../src/modules/auth/access-token';
import { createHeadless } from './device';
import type { Stack } from './stack';

interface Expected {
  chatId: number;
  unread: number;
  readUpTo: number;
  messages: { seq: number; text: string | null; state: string; recent: boolean }[];
}

/** The truth for one user, read straight from the tables. */
const projection = async (stack: Stack, userId: bigint): Promise<Expected[]> => {
  const members = await stack.db.membership.findMany({
    where: { userId, removedAt: null },
    orderBy: { chatId: 'asc' },
  });
  return Promise.all(
    members.map(async (member) => {
      const [counted] = await stack.db.$queryRaw<{ n: bigint }[]>`
        SELECT unread_count(${member.chatId}, ${userId}) AS n`;
      const messages = await stack.db.$queryRaw<
        { seq: bigint; text: string | null; state: string; recent: boolean }[]
      >`SELECT x.seq, x.text, x.state, x.created_at >= ${member.joinedAt} AS recent
        FROM messages x WHERE x.chat_id = ${member.chatId} AND x.seq > ${member.historyFromSeq}
          AND NOT EXISTS (SELECT 1 FROM hidden_messages h WHERE h.user_id = ${userId}
                          AND h.chat_id = x.chat_id AND h.seq = x.seq)
        ORDER BY x.seq`;
      return {
        chatId: Number(member.chatId),
        unread: Number(counted?.n),
        readUpTo: Number(member.readUpTo),
        messages: messages.map((m) => ({ ...m, seq: Number(m.seq) })),
      };
    }),
  );
};

/**
 * Replays the user's whole change feed through the real sync endpoint into an empty
 * device and compares the result with the tables.
 */
const replay = async (stack: Stack, userId: bigint): Promise<void> => {
  const now = stack.clock.now();
  const session = await stack.db.session.create({
    data: { userId, userAgent: 'auditor', ip: 'audit', createdAt: now, lastActiveAt: now },
  });
  const tokens = createAccessTokens(stack.env['JWT_ACCESS_SECRET'] ?? '', 900);
  const token = await tokens.sign({ userId, sessionId: session.id }, now);
  const api = stack.client(Number(userId)).as(token);
  const user = { id: Number(userId), username: '', email: '' };
  const device = createHeadless({ user, sessionId: Number(session.id), token, api });
  const { resets } = await device.sync();
  await stack.db.session.delete({ where: { id: session.id } });
  // A feed older than the sync window is replaced by a snapshot, which has no history.
  if (resets > 0) return;
  const seen = device.snapshot();
  const truth = await projection(stack, userId);
  const label = `replayed feed of user ${userId}`;
  expect(
    seen.map((c) => c.chatId),
    label,
  ).toEqual(truth.map((c) => c.chatId));
  for (const [index, expected] of truth.entries()) {
    const chat = seen[index];
    if (!chat) continue;
    expect([chat.unread, chat.readUpTo], `${label}, chat ${chat.chatId}`).toEqual([
      expected.unread,
      expected.readUpTo,
    ]);
    const got = new Map(chat.messages.map((m) => [m.seq, [m.text, m.state]]));
    for (const message of expected.messages.filter((m) => m.recent)) {
      expect(got.get(message.seq), `${label}, ${chat.chatId}:${message.seq}`).toEqual([
        message.text,
        message.state,
      ]);
    }
    const allowed = new Set(expected.messages.map((m) => m.seq));
    expect(
      [...got.keys()].filter((seq) => !allowed.has(seq)),
      `${label}: leaked`,
    ).toEqual([]);
  }
};

/** Recomputes everything from scratch and compares it with what is stored and served. */
export const assertInvariants = async (
  stack: Stack,
  options: { readonly replay?: boolean } = {},
): Promise<void> => {
  for (const { name, sql, sinceBaseline } of STATE_CHECKS) {
    const values = sinceBaseline ? ['-infinity'] : [];
    const rows = await stack.db.$queryRawUnsafe<unknown[]>(sql, ...values);
    expect(rows, name).toEqual([]);
  }
  if (options.replay === false) return;
  await stack.db.$queryRaw`SELECT sequence_changes()`;
  const users = await stack.db.user.findMany({
    where: { bannedAt: null },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  for (let at = 0; at < users.length; at += 8) {
    await Promise.all(users.slice(at, at + 8).map((user) => replay(stack, user.id)));
  }
};
