import type { Db } from '@messenger/db/client';
import type { Presence } from '@messenger/shared/schemas/socket';
import type { PresenceStore } from './presence.store';

/** The people among `userIds` who share a current chat with the watcher. */
export const sharingChats = async (
  db: Db,
  watcherId: number,
  userIds: readonly number[],
): Promise<number[]> => {
  const rows = await db.$queryRaw<{ user_id: bigint }[]>`
    SELECT DISTINCT theirs.user_id FROM memberships mine
    JOIN memberships theirs ON theirs.chat_id = mine.chat_id AND theirs.removed_at IS NULL
    WHERE mine.user_id = ${watcherId} AND mine.removed_at IS NULL
      AND theirs.user_id = ANY(${[...userIds]}::bigint[]) AND theirs.user_id <> ${watcherId}`;
  return rows.map((row) => Number(row.user_id));
};

/** Which of the (watcher, person) pairs share a current chat, as `watcher:person`. */
export const sharingPairs = async (
  db: Db,
  pairs: readonly (readonly [number, number])[],
): Promise<ReadonlySet<string>> => {
  if (pairs.length === 0) return new Set();
  // LIMIT keeps this one index lookup per pair, whatever the size of the groups.
  const rows = await db.$queryRaw<{ watcher: bigint; person: bigint }[]>`
    SELECT p.watcher, p.person
    FROM unnest(${pairs.map(([watcher]) => watcher)}::bigint[],
                ${pairs.map(([, person]) => person)}::bigint[]) AS p (watcher, person)
    CROSS JOIN LATERAL (
      SELECT 1 FROM memberships mine
      JOIN memberships theirs ON theirs.chat_id = mine.chat_id AND theirs.removed_at IS NULL
      WHERE mine.user_id = p.watcher AND mine.removed_at IS NULL
        AND theirs.user_id = p.person
      LIMIT 1) AS shared
    WHERE p.watcher <> p.person`;
  return new Set(rows.map((row) => `${row.watcher}:${row.person}`));
};

/** What is true of each person, whoever is watching. */
export const factsOf = async (db: Db, store: PresenceStore, userIds: readonly number[]) => {
  const online = await store.onlineUsers(userIds).catch(() => new Set<number>());
  const users = await db.$queryRaw<{ id: number; hidden: boolean; seen: Date | null }[]>`
    SELECT id::float8 AS id, hide_last_seen AS hidden, last_seen_at AS seen
    FROM users WHERE id = ANY(${[...userIds]}::bigint[])`;
  return users.map((user) => ({
    userId: user.id,
    online: online.has(user.id),
    hideLastSeen: user.hidden,
    lastSeenAt: user.seen?.toISOString() ?? null,
  }));
};

export const sameFacts = (a: Facts | undefined, b: Facts): boolean =>
  a?.online === b.online && a.hideLastSeen === b.hideLastSeen && a.lastSeenAt === b.lastSeenAt;

export type Facts = Awaited<ReturnType<typeof factsOf>>[number];

/** A blocker shows as permanently away, and a hidden "last seen" is never sent. */
export const shownTo = (facts: Facts, blocked: boolean): Presence => {
  const online = !blocked && facts.online;
  const hidden = blocked || facts.hideLastSeen || online;
  return { userId: facts.userId, online, lastSeenAt: hidden ? null : facts.lastSeenAt };
};

/** Active blocks from any of `blockers` against any of `watchers`, as `blocker:watcher`. */
export const blocksAgainst = async (
  db: Db,
  blockers: readonly number[],
  watchers: readonly number[],
): Promise<ReadonlySet<string>> => {
  const rows = await db.$queryRaw<{ blocker_id: bigint; blocked_id: bigint }[]>`
    SELECT blocker_id, blocked_id FROM blocks
    WHERE blocker_id = ANY(${[...blockers]}::bigint[])
      AND blocked_id = ANY(${[...watchers]}::bigint[]) AND active`;
  return new Set(rows.map((row) => `${row.blocker_id}:${row.blocked_id}`));
};

/** What a watcher may know of each person. */
export const presenceFor = async (
  db: Db,
  store: PresenceStore,
  watcherId: number,
  userIds: readonly number[],
): Promise<Presence[]> => {
  if (userIds.length === 0) return [];
  const facts = await factsOf(db, store, userIds);
  const blocks = await blocksAgainst(db, userIds, [watcherId]);
  return facts.map((one) => shownTo(one, blocks.has(`${one.userId}:${watcherId}`)));
};
