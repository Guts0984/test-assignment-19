import { requireMember } from '../core/access';
import type { Deps } from '../core/deps';

export const listMembers = async (
  { db }: Deps,
  userId: bigint,
  chatId: number,
  page: {
    readonly after: number;
    readonly limit: number;
    readonly prefix?: string | undefined;
  },
) => {
  await requireMember(db, chatId, userId);
  const rows = await db.$queryRaw<{ user_id: bigint; username: string; role: string }[]>`
    SELECT m.user_id, u.username, m.role FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.chat_id = ${chatId} AND m.removed_at IS NULL AND m.user_id > ${page.after}
      AND starts_with(u.username, ${page.prefix ?? ''})
    ORDER BY m.user_id LIMIT ${page.limit + 1}`;
  const members = rows.slice(0, page.limit).map((row) => ({
    userId: Number(row.user_id),
    username: row.username,
    role: row.role as 'owner' | 'admin' | 'member',
  }));
  const more = rows.length > page.limit;
  return { members, nextAfter: more ? (members.at(-1)?.userId ?? null) : null };
};
