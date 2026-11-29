import type { SeedChat } from '../domain/chats';
import type { CopyValue } from '../domain/copy-format';
import { chatMembers } from '../domain/members';
import { createdAt } from '../domain/messages';
import { BIG_GROUP_ID } from '../domain/profile';

type Rows = Iterable<readonly CopyValue[]>;

export const CHAT_COLUMNS = [
  'id',
  'type',
  'title',
  'history_visible',
  'last_seq',
  'last_message_at',
  'member_count',
  'dm_user_low',
  'dm_user_high',
  'created_at',
] as const;

export function* chatRows(chats: readonly SeedChat[], anchor: Date): Rows {
  for (const chat of chats) {
    const direct = chat.type === 'direct';
    yield [
      chat.id,
      chat.type,
      direct ? null : chat.id === BIG_GROUP_ID ? 'Everyone' : `Group ${chat.id}`,
      chat.historyVisible,
      chat.messageCount,
      createdAt(chat, chat.messageCount, anchor),
      chat.members.length,
      direct ? (chat.members[0] ?? null) : null,
      direct ? (chat.members[1] ?? null) : null,
      createdAt(chat, 1, anchor),
    ];
  }
}

export const MEMBERSHIP_COLUMNS = [
  'chat_id',
  'user_id',
  'role',
  'joined_seq',
  'history_from_seq',
  'read_up_to',
  'muted_forever',
  'joined_at',
] as const;

export function* membershipRows(chats: readonly SeedChat[], seed: number, anchor: Date): Rows {
  for (const chat of chats) {
    const joined = createdAt(chat, 1, anchor);
    for (const m of chatMembers(chat, seed)) {
      yield [chat.id, m.userId, m.role, 0, 0, m.readUpTo, m.mutedForever, joined];
    }
  }
}

export const PERIOD_COLUMNS = [
  'chat_id',
  'user_id',
  'joined_seq',
  'history_from_seq',
  'joined_at',
] as const;

export function* periodRows(chats: readonly SeedChat[], anchor: Date): Rows {
  for (const chat of chats) {
    const joined = createdAt(chat, 1, anchor);
    for (const userId of chat.members) yield [chat.id, userId, 0, 0, joined];
  }
}

export const DELIVERY_COLUMNS = ['chat_id', 'top_seq', 'top_user', 'second_seq'] as const;

/** Seeded history has been delivered. */
export function* deliveryRows(chats: readonly SeedChat[]): Rows {
  for (const chat of chats) {
    yield [chat.id, chat.messageCount, chat.members[0] ?? 1, chat.messageCount];
  }
}

/**
 * Every fifth group pins its newest message that still exists: which ones are deleted
 * is only known once they are loaded. `$1` is the pinning time.
 */
export const PIN_NEWEST = `
  INSERT INTO pins (chat_id, seq, pinned_by, pinned_at)
  SELECT c.id, last.seq, owner.user_id, $1::timestamptz
  FROM chats c
  JOIN memberships owner ON owner.chat_id = c.id AND owner.role = 'owner'
  CROSS JOIN LATERAL (SELECT seq FROM messages x
    WHERE x.chat_id = c.id AND x.state <> 'deleted' ORDER BY seq DESC LIMIT 1) last
  WHERE c.type = 'group' AND c.id % 5 = 1`;
