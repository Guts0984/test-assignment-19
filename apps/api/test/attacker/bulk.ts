import { randomUUID } from 'node:crypto';
import { issuePushToken } from '@messenger/shared/push/token';
import type { Stack } from './stack';

export interface Offline {
  readonly userId: bigint;
  readonly token: string;
}

/**
 * Many offline members with one push device each, written as the API writes them, for
 * volumes that would take too long to create request by request.
 */
export const addOfflineMembers = async (
  stack: Stack,
  chatId: number,
  count: number,
): Promise<Offline[]> => {
  const secret = stack.env['PUSH_TOKEN_SECRET'] ?? '';
  const prefix = `b${randomUUID().slice(0, 8)}`;
  const tokens = Array.from({ length: count }, (_, i) => issuePushToken(secret, `${prefix}-${i}`));
  const now = stack.clock.now();
  const rows = await stack.db.$transaction(
    async (tx) => {
      const users = await tx.$queryRaw<{ id: bigint; n: number }[]>`
        INSERT INTO users (email, username, password_hash, created_at)
        SELECT ${prefix} || i || '@bulk.test', ${prefix} || '_' || i, 'x', ${now}
        FROM generate_series(0, ${count - 1}::int) i
        RETURNING id, split_part(username, '_', 2)::int AS n`;
      const ids = users.map((u) => u.id);
      const ordered = users.map((u) => tokens[u.n] ?? '');
      await tx.$executeRaw`
        INSERT INTO sessions (user_id, user_agent, ip, push_token, created_at, last_active_at)
        SELECT id, 'bulk', 'bulk', token, ${now}, ${now}
        FROM unnest(${ids}::bigint[], ${ordered}::text[]) AS t (id, token)`;
      await tx.$executeRaw`
        INSERT INTO memberships (chat_id, user_id, role, joined_seq, history_from_seq, read_up_to, joined_at)
        SELECT c.id, t.id, 'member', c.last_seq, 0, c.last_seq, ${now}
        FROM chats c, unnest(${ids}::bigint[]) AS t (id) WHERE c.id = ${chatId}`;
      await tx.$executeRaw`
        INSERT INTO membership_periods (chat_id, user_id, joined_seq, history_from_seq, joined_at)
        SELECT chat_id, user_id, joined_seq, history_from_seq, joined_at FROM memberships
        WHERE chat_id = ${chatId} AND user_id = ANY(${ids}::bigint[])`;
      await tx.$executeRaw`
        INSERT INTO change_events (chat_id, user_id, kind, created_at)
        SELECT ${chatId}, id, 'joined', ${now} FROM unnest(${ids}::bigint[]) AS t (id)`;
      await tx.$executeRaw`
        UPDATE chats SET member_count = member_count + ${count} WHERE id = ${chatId}`;
      return users;
    },
    { timeout: 60_000 },
  );
  return rows.map((row) => ({ userId: row.id, token: tokens[row.n] ?? '' }));
};
