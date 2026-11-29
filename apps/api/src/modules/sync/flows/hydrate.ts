import type { Change } from '@messenger/shared/schemas/changes';
import type { Tx } from '../../core/deps';
import { chatEntities, selfEntity, unreadChanges } from '../../entities/chats';
import { messageChanges } from './messages';
import { deliveryChanges, ownChanges, readChanges } from './people';
import type { Plan } from './plan';

export interface HydrateOptions {
  readonly userId: bigint;
  /** Feed head read before hydrating. */
  readonly head: number;
  readonly maxReceiptMembers: number;
}

/** Chats where unread counts depend on the newly (un)blocked people. */
const sharedChats = async (tx: Tx, userId: bigint, others: readonly bigint[]) => {
  if (others.length === 0) return [];
  const rows = await tx.$queryRaw<{ chat_id: bigint }[]>`
    SELECT DISTINCT mine.chat_id FROM memberships mine
    JOIN memberships theirs ON theirs.chat_id = mine.chat_id
    WHERE mine.user_id = ${userId} AND mine.removed_at IS NULL
      AND theirs.user_id = ANY(${[...others]}::bigint[])`;
  return rows.map((row) => row.chat_id);
};

/**
 * Turns a plan into current state. Only chats the user belongs to now yield anything;
 * a chat they left yields only the removal.
 */
export const hydrate = async (
  tx: Tx,
  plan: Plan,
  { userId, head, maxReceiptMembers }: HydrateOptions,
): Promise<Change[]> => {
  for (const id of await sharedChats(tx, userId, [...plan.blocks])) plan.unread.add(id);
  const chatIds = [...new Set([...plan.unread, ...plan.removed])];
  const all = await tx.membership.findMany({ where: { userId, chatId: { in: chatIds } } });
  const members = new Map(all.filter((m) => !m.removedAt).map((m) => [m.chatId, m]));
  const removals: Change[] = all
    .filter((m) => m.removedAt && plan.removed.has(m.chatId))
    .map((m) => ({ type: 'chatRemoved', chatId: Number(m.chatId), rev: Number(m.rev) }));
  const pick = (ids: ReadonlySet<bigint>) => [...ids].flatMap((id) => members.get(id) ?? []);
  const selves = pick(plan.selves).map(selfEntity);
  const counted = [...plan.unread].filter((id) => members.has(id));
  // Independent reads run side by side; each page is made of current state anyway.
  const [chats, messages, reads, deliveries, own, unread] = await Promise.all([
    chatEntities(tx, pick(plan.chats)),
    messageChanges(tx, userId, members, plan),
    readChanges(tx, userId, members, plan, maxReceiptMembers),
    deliveryChanges(tx, members, plan),
    ownChanges(tx, userId, plan),
    unreadChanges(tx, userId, counted, head),
  ]);
  return [
    ...removals,
    ...chats.map((chat): Change => ({ type: 'chat', chat })),
    ...selves.map((self): Change => ({ type: 'self', self })),
    ...messages,
    ...reads,
    ...deliveries,
    ...own,
    ...unread,
  ];
};
