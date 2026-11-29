import type { Client } from 'pg';
import { DEMO_COUNT, MODERATOR_ID, type Profile } from '../domain/profile';
import { DEVICES_PER_DEMO_USER } from '../rows/accounts';

export interface Check {
  readonly name: string;
  readonly sql: string;
  /** `exactly` compares for equality, `atLeast` for a minimum. */
  readonly expected: { readonly exactly: number } | { readonly atLeast: number };
}

const exactly = (name: string, n: number, sql: string): Check => ({
  name,
  sql,
  expected: { exactly: n },
});
const atLeast = (name: string, n: number, sql: string): Check => ({
  name,
  sql,
  expected: { atLeast: n },
});
const none = (name: string, sql: string): Check => exactly(name, 0, sql);

const volumeChecks = (p: Profile): readonly Check[] => [
  exactly('users', p.users, 'SELECT count(*) FROM users'),
  exactly('direct chats', p.directChats, "SELECT count(*) FROM chats WHERE type = 'direct'"),
  exactly('groups', p.groups, "SELECT count(*) FROM chats WHERE type = 'group'"),
  exactly('messages', p.messages, 'SELECT count(*) FROM messages'),
  exactly(
    'big group members',
    p.bigGroupMembers,
    'SELECT count(*) FROM memberships WHERE chat_id = 1',
  ),
  exactly(
    'big group messages',
    p.bigGroupMessages,
    'SELECT count(*) FROM messages WHERE chat_id = 1',
  ),
  atLeast(
    'days of history',
    700,
    'SELECT extract(day FROM max(created_at) - min(created_at)) FROM messages',
  ),
  atLeast(
    'edited messages',
    p.messages / 100,
    "SELECT count(*) FROM messages WHERE state = 'edited'",
  ),
  atLeast(
    'deleted messages',
    p.messages / 200,
    "SELECT count(*) FROM messages WHERE state = 'deleted'",
  ),
  atLeast('reactions', p.messages / 50, 'SELECT count(*) FROM reactions'),
  atLeast('attachments', p.messages / 500, 'SELECT count(*) FROM attachments'),
];

const consistencyChecks: readonly Check[] = [
  none(
    'chats whose seqs are not 1..last_seq',
    `
    SELECT count(*) FROM chats c
    LEFT JOIN (SELECT chat_id, count(*) n, min(seq) lo, max(seq) hi, max(created_at) at
               FROM messages GROUP BY chat_id) m ON m.chat_id = c.id
    WHERE coalesce(m.n, 0) <> c.last_seq OR coalesce(m.hi, 0) <> c.last_seq
       OR coalesce(m.lo, 1) <> 1 OR m.at IS DISTINCT FROM c.last_message_at`,
  ),
  none(
    'messages dated before their predecessor',
    `
    SELECT count(*) FROM (SELECT created_at < lag(created_at) OVER (PARTITION BY chat_id ORDER BY seq) AS bad
                          FROM messages) m WHERE bad`,
  ),
  none(
    'wrong member counts',
    `
    SELECT count(*) FROM chats c WHERE c.member_count <>
      (SELECT count(*) FROM memberships m WHERE m.chat_id = c.id AND m.removed_at IS NULL)`,
  ),
  none(
    'groups without exactly one owner',
    `
    SELECT count(*) FROM chats c WHERE c.type = 'group' AND 1 <>
      (SELECT count(*) FROM memberships m WHERE m.chat_id = c.id AND m.role = 'owner')`,
  ),
  none(
    'read markers past the end',
    `
    SELECT count(*) FROM memberships m JOIN chats c ON c.id = m.chat_id WHERE m.read_up_to > c.last_seq`,
  ),
  none(
    'messages from non-members',
    `
    SELECT count(*) FROM messages x WHERE NOT EXISTS
      (SELECT 1 FROM memberships m WHERE m.chat_id = x.chat_id AND m.user_id = x.sender_id)`,
  ),
  none(
    'reaction counts that disagree with reactions',
    `
    WITH actual AS (
      SELECT message_id, jsonb_object_agg(emoji, n) AS counts
      FROM (SELECT message_id, emoji, count(*) n FROM reactions GROUP BY 1, 2) r GROUP BY 1)
    SELECT count(*) FROM messages m FULL JOIN actual a ON a.message_id = m.id
    WHERE coalesce(a.counts, '{}') <> coalesce(m.reaction_counts, '{}')
      AND (a.message_id IS NOT NULL OR m.reaction_counts <> '{}')`,
  ),
  none(
    'attachments without a file or message',
    `
    SELECT count(*) FROM attachments a
    LEFT JOIN files f ON f.id = a.file_id LEFT JOIN messages m ON m.id = a.message_id
    WHERE f.id IS NULL OR m.id IS NULL OR m.state = 'deleted'`,
  ),
  none(
    'pins on deleted messages',
    `
    SELECT count(*) FROM pins p JOIN messages x ON x.chat_id = p.chat_id AND x.seq = p.seq
    WHERE x.state = 'deleted'`,
  ),
  none(
    'membership periods missing',
    `
    SELECT count(*) FROM memberships m WHERE NOT EXISTS
      (SELECT 1 FROM membership_periods p WHERE p.chat_id = m.chat_id AND p.user_id = m.user_id)`,
  ),
];

const demoChecks: readonly Check[] = [
  exactly('moderator', 1, `SELECT count(*) FROM users WHERE is_moderator AND id = ${MODERATOR_ID}`),
  ...Array.from({ length: DEMO_COUNT }, (_, i) => i + 1).flatMap((id) => [
    atLeast(
      `demo ${id}: chats with unread`,
      24,
      `
      SELECT count(*) FROM memberships WHERE user_id = ${id} AND unread_count(chat_id, user_id) > 0`,
    ),
    atLeast(
      `demo ${id}: muted chats`,
      1,
      `
      SELECT count(*) FROM memberships WHERE user_id = ${id} AND muted_forever`,
    ),
    atLeast(
      `demo ${id}: blocked users`,
      1,
      `SELECT count(*) FROM blocks WHERE blocker_id = ${id} AND active`,
    ),
    exactly(
      `demo ${id}: devices with push tokens`,
      DEVICES_PER_DEMO_USER,
      `
      SELECT count(*) FROM sessions WHERE user_id = ${id} AND push_token IS NOT NULL`,
    ),
  ]),
];

export const seedChecks = (profile: Profile): readonly Check[] => [
  ...volumeChecks(profile),
  ...consistencyChecks,
  ...demoChecks,
];

export interface CheckResult {
  readonly name: string;
  readonly actual: number;
  readonly passed: boolean;
}

export const runChecks = async (
  client: Client,
  checks: readonly Check[],
): Promise<readonly CheckResult[]> => {
  const results: CheckResult[] = [];
  for (const { name, sql, expected } of checks) {
    const rows = await client.query<Record<string, string>>(sql);
    const actual = Number(Object.values(rows.rows[0] ?? {})[0]);
    const passed = 'exactly' in expected ? actual === expected.exactly : actual >= expected.atLeast;
    results.push({ name, actual, passed });
  }
  return results;
};
