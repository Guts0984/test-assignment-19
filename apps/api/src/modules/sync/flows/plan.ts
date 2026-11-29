import type { FeedRow } from '../repo/feed';

export interface SeqRef {
  readonly chatId: bigint;
  readonly seq: bigint;
}

/** Which current entities a page of the feed calls for, each listed once. */
export interface Plan {
  readonly chats: Set<bigint>;
  readonly selves: Set<bigint>;
  readonly lastMessages: Set<bigint>;
  readonly messages: Map<string, SeqRef>;
  readonly hidden: Map<string, SeqRef>;
  readonly myReactions: Map<string, SeqRef>;
  readonly readers: Map<string, { chatId: bigint; userId: bigint }>;
  readonly allReaders: Set<bigint>;
  readonly delivery: Set<bigint>;
  readonly removed: Set<bigint>;
  readonly unread: Set<bigint>;
  readonly blocks: Set<bigint>;
  settings: boolean;
}

export const emptyPlan = (): Plan => ({
  chats: new Set(),
  selves: new Set(),
  lastMessages: new Set(),
  messages: new Map(),
  hidden: new Map(),
  myReactions: new Map(),
  readers: new Map(),
  allReaders: new Set(),
  delivery: new Set(),
  removed: new Set(),
  unread: new Set(),
  blocks: new Set(),
  settings: false,
});

/** Everything about a chat, as a newly joined member needs it. */
export const wantChat = (plan: Plan, chatId: bigint): void => {
  for (const set of [plan.chats, plan.selves, plan.lastMessages, plan.allReaders]) set.add(chatId);
  plan.delivery.add(chatId);
  plan.unread.add(chatId);
};

const add = (plan: Plan, row: FeedRow): void => {
  if (row.kind === 'settings') plan.settings = true;
  if (row.kind === 'block' && row.ref !== null) plan.blocks.add(row.ref);
  const chatId = row.chat_id;
  if (chatId === null) return;
  if (row.kind === 'removed') {
    plan.removed.add(chatId);
    return;
  }
  plan.unread.add(chatId);
  if (row.kind === 'joined') wantChat(plan, chatId);
  if (row.kind === 'chat') plan.chats.add(chatId);
  if (row.kind === 'self') plan.selves.add(chatId);
  if (row.kind === 'delivery') plan.delivery.add(chatId);
  if (row.ref === null) return;
  const ref = { chatId, seq: row.ref };
  const key = `${chatId}:${row.ref}`;
  if (row.kind === 'message') plan.messages.set(key, ref);
  if (row.kind === 'read') plan.readers.set(key, { chatId, userId: row.ref });
  if (row.kind === 'myReaction') plan.myReactions.set(key, ref);
  if (row.kind === 'hidden') {
    plan.hidden.set(key, ref);
    // The chat list may now need an older message as the newest visible one.
    plan.lastMessages.add(chatId);
  }
};

export const planFor = (rows: readonly FeedRow[]): Plan => {
  const plan = emptyPlan();
  for (const row of rows) add(plan, row);
  return plan;
};
