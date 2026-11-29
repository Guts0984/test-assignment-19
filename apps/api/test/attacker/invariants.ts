import { expect } from 'vitest';
import { createAccessTokens } from '../../src/modules/auth/access-token';
import { createHeadless } from './device';
import type { Stack } from './stack';

/** Each query returns the rows that break an invariant, so every result must be empty. */
const BROKEN: Readonly<Record<string, string>> = {
  'seqs are 1..last_seq': `
    SELECT c.id FROM chats c
    LEFT JOIN (SELECT chat_id, count(*) n, min(seq) lo, max(seq) hi FROM messages GROUP BY 1) m
      ON m.chat_id = c.id
    WHERE coalesce(m.n, 0) <> c.last_seq OR coalesce(m.hi, 0) <> c.last_seq
       OR coalesce(m.lo, 1) <> 1`,
  'one message per sender and client id': `
    SELECT sender_id FROM messages GROUP BY sender_id, client_msg_id HAVING count(*) > 1`,
  'unread equals a row by row recount': `
    SELECT m.chat_id, m.user_id FROM memberships m WHERE m.removed_at IS NULL
      AND unread_count(m.chat_id, m.user_id) <> (
        SELECT count(*) FROM messages x
        WHERE x.chat_id = m.chat_id AND x.seq > m.read_up_to AND x.seq > m.history_from_seq
          AND x.state <> 'deleted' AND x.sender_id <> m.user_id
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = m.user_id
                          AND b.blocked_id = x.sender_id AND b.active)
          AND NOT EXISTS (SELECT 1 FROM hidden_messages h WHERE h.user_id = m.user_id
                          AND h.chat_id = x.chat_id AND h.seq = x.seq))`,
  'read markers stay within the chat': `
    SELECT m.chat_id FROM memberships m JOIN chats c ON c.id = m.chat_id
    WHERE m.read_up_to > c.last_seq OR m.read_up_to < 0`,
  'member counts and owners': `
    SELECT c.id FROM chats c
    LEFT JOIN LATERAL (
      SELECT count(*) n, count(*) FILTER (WHERE role = 'owner') owners
      FROM memberships m WHERE m.chat_id = c.id AND m.removed_at IS NULL) m ON true
    WHERE c.member_count <> m.n
       OR (c.type = 'group' AND c.archived_at IS NULL AND m.owners <> 1)`,
  'deleted messages leave nothing behind': `
    SELECT x.id FROM messages x WHERE x.state = 'deleted' AND (
      x.text IS NOT NULL OR x.link_preview IS NOT NULL
      OR EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = x.id)
      OR EXISTS (SELECT 1 FROM reactions r WHERE r.message_id = x.id)
      OR EXISTS (SELECT 1 FROM mentions t WHERE t.message_id = x.id)
      OR EXISTS (SELECT 1 FROM pins p WHERE p.chat_id = x.chat_id AND p.seq = x.seq))`,
  'reaction counts match reactions': `
    SELECT m.id FROM messages m LEFT JOIN (
      SELECT message_id, jsonb_object_agg(emoji, n) AS counts
      FROM (SELECT message_id, emoji, count(*) n FROM reactions GROUP BY 1, 2) r GROUP BY 1) a
      ON a.message_id = m.id
    WHERE coalesce(a.counts, '{}') <> m.reaction_counts`,
  'every message is in the change feed': `
    SELECT x.id FROM messages x WHERE NOT EXISTS (SELECT 1 FROM change_events e
      WHERE e.chat_id = x.chat_id AND e.kind = 'message' AND e.ref = x.seq)`,
  'every membership change is in the change feed': `
    SELECT m.chat_id, m.user_id FROM memberships m WHERE NOT EXISTS (
      SELECT 1 FROM change_events e WHERE e.chat_id = m.chat_id AND e.user_id = m.user_id
        AND e.kind = CASE WHEN m.removed_at IS NULL THEN 'joined' ELSE 'removed' END)`,
  'every hidden message and block is in the change feed': `
    SELECT h.user_id FROM hidden_messages h WHERE NOT EXISTS (SELECT 1 FROM change_events e
      WHERE e.user_id = h.user_id AND e.chat_id = h.chat_id AND e.kind = 'hidden' AND e.ref = h.seq)
    UNION ALL
    SELECT b.blocker_id FROM blocks b WHERE NOT EXISTS (SELECT 1 FROM change_events e
      WHERE e.user_id = b.blocker_id AND e.kind = 'block' AND e.ref = b.blocked_id)`,
  'invite uses are exact': `
    SELECT i.id FROM invites i WHERE i.uses > i.max_uses
      OR i.uses <> (SELECT count(*) FROM invite_uses u WHERE u.invite_id = i.id)`,
  'removed members got nothing after removal': `
    SELECT p.chat_id, p.user_id FROM membership_periods p
    JOIN memberships m ON m.chat_id = p.chat_id AND m.user_id = p.user_id
    WHERE m.removed_at IS NOT NULL AND p.removed_seq = m.removed_seq AND (
      EXISTS (SELECT 1 FROM messages x WHERE x.chat_id = p.chat_id AND x.sender_id = p.user_id
              AND x.seq > p.removed_seq))`,
};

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
  for (const [name, sql] of Object.entries(BROKEN)) {
    const rows = await stack.db.$queryRawUnsafe<unknown[]>(sql);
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
