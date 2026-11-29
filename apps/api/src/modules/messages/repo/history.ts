import type { History } from '@messenger/shared/schemas/api/messages';
import { requireMember, type Membership } from '../../core/access';
import type { Deps, Tx } from '../../core/deps';
import { hydrateMessages } from '../../entities/messages';

export interface Page {
  readonly before?: number | undefined;
  readonly after?: number | undefined;
  readonly around?: number | undefined;
  readonly limit: number;
}

type Direction = 'older' | 'newer';

/** Up to `limit + 1` visible seqs on one side of `from`, nearest first. */
const side = async (
  tx: Tx,
  { userId, chatId, historyFromSeq }: Membership,
  direction: Direction,
  from: bigint,
  limit: number,
): Promise<bigint[]> => {
  const floor = direction === 'newer' && from > historyFromSeq ? from : historyFromSeq;
  const ceiling = direction === 'older' ? from : BigInt(Number.MAX_SAFE_INTEGER);
  const rows =
    direction === 'older'
      ? await tx.$queryRaw<{ seq: bigint }[]>`
          SELECT m.seq FROM messages m
          WHERE m.chat_id = ${chatId} AND m.seq > ${floor} AND m.seq < ${ceiling}
            AND NOT EXISTS (SELECT 1 FROM hidden_messages h
              WHERE h.user_id = ${userId} AND h.chat_id = m.chat_id AND h.seq = m.seq)
          ORDER BY m.seq DESC LIMIT ${limit + 1}`
      : await tx.$queryRaw<{ seq: bigint }[]>`
          SELECT m.seq FROM messages m
          WHERE m.chat_id = ${chatId} AND m.seq > ${floor}
            AND NOT EXISTS (SELECT 1 FROM hidden_messages h
              WHERE h.user_id = ${userId} AND h.chat_id = m.chat_id AND h.seq = m.seq)
          ORDER BY m.seq ASC LIMIT ${limit + 1}`;
  return rows.map((row) => row.seq);
};

const select = async (tx: Tx, member: Membership, { before, after, around, limit }: Page) => {
  if (after !== undefined) {
    const newer = await side(tx, member, 'newer', BigInt(after), limit);
    return { older: [], newer, olderLimit: 0, newerLimit: limit };
  }
  if (around !== undefined) {
    const olderLimit = Math.ceil(limit / 2);
    const newerLimit = limit - olderLimit;
    const older = await side(tx, member, 'older', BigInt(around) + 1n, olderLimit);
    const newer = await side(tx, member, 'newer', BigInt(around), newerLimit);
    return { older, newer, olderLimit, newerLimit };
  }
  const from = BigInt(before ?? Number.MAX_SAFE_INTEGER);
  const older = await side(tx, member, 'older', from, limit);
  return { older, newer: [], olderLimit: limit, newerLimit: 0 };
};

export const readHistory = async (
  { db }: Deps,
  userId: bigint,
  chatId: number,
  page: Page,
): Promise<History> => {
  const { member } = await requireMember(db, chatId, userId);
  const { older, newer, olderLimit, newerLimit } = await select(db, member, page);
  const seqs = [...older.slice(0, olderLimit), ...newer.slice(0, newerLimit)];
  const rows = await db.message.findMany({
    where: { chatId, seq: { in: seqs } },
    orderBy: { seq: 'asc' },
  });
  const historyFrom = new Map([[member.chatId, member.historyFromSeq]]);
  const messages = await hydrateMessages(db, rows, { userId, historyFrom });
  const reactions = await db.reaction.findMany({
    where: { userId, messageId: { in: rows.map((row) => row.id) } },
  });
  const myReactions = reactions.flatMap((reaction) => {
    const row = rows.find((r) => r.id === reaction.messageId);
    return row ? [{ seq: Number(row.seq), emoji: reaction.emoji, rev: Number(row.rev) }] : [];
  });
  const lowest = rows[0]?.seq;
  // With `after`, older history exists if the page does not start at the first visible seq.
  const hasMoreBefore =
    page.after === undefined
      ? older.length > olderLimit
      : lowest !== undefined && lowest - 1n > member.historyFromSeq;
  const hasMoreAfter =
    page.after === undefined && page.around === undefined
      ? page.before !== undefined
      : newer.length > newerLimit;
  return { messages, myReactions, hasMoreBefore, hasMoreAfter };
};
