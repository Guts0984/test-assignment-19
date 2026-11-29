import type { Change, SyncPage } from '../schemas/changes';
import type { Message } from '../schemas/entities';
import { mergeDelivery, mergeUnread, newer, putMessage } from './entities';
import { emptySlot, type ChatSlot, type DeviceState } from './state';

type Draft = { -readonly [K in keyof ChatSlot]: ChatSlot[K] } & {
  messages: Record<number, Message>;
};

const draftOf = (slot: ChatSlot): Draft => ({ ...slot, messages: { ...slot.messages } });

type ChatChange = Exclude<Change, { type: 'block' | 'settings' }>;

const applyToSlot = (slot: Draft, change: ChatChange): void => {
  switch (change.type) {
    case 'chat':
      slot.chat = newer(slot.chat, change.chat);
      slot.lastSeq = Math.max(slot.lastSeq, change.chat.lastSeq);
      return;
    case 'self':
      slot.self = newer(slot.self, change.self);
      return;
    case 'chatRemoved':
      slot.removedRev = Math.max(slot.removedRev, change.rev);
      return;
    case 'message':
      putMessage(slot.messages, change.message);
      slot.lastSeq = Math.max(slot.lastSeq, change.message.seq);
      return;
    case 'messageHidden':
      slot.hidden = { ...slot.hidden, [change.seq]: true };
      return;
    case 'myReaction': {
      const current = slot.myReactions[change.seq] ?? null;
      const next = newer(current, { emoji: change.emoji, rev: change.rev });
      slot.myReactions = { ...slot.myReactions, [change.seq]: next };
      return;
    }
    case 'read': {
      const seen = slot.readers[change.userId] ?? 0;
      slot.readers = { ...slot.readers, [change.userId]: Math.max(seen, change.readUpTo) };
      return;
    }
    case 'delivery': {
      const { topSeq, topUserId, secondSeq } = change;
      slot.delivery = mergeDelivery(slot.delivery, { topSeq, topUserId, secondSeq });
      return;
    }
    case 'unread': {
      const { count, upToSeq, readUpTo, at } = change;
      slot.unread = mergeUnread(slot.unread, { count, upToSeq, readUpTo, at });
    }
  }
};

const chatIdOf = (change: ChatChange): number => {
  switch (change.type) {
    case 'chat':
      return change.chat.id;
    case 'self':
      return change.self.chatId;
    case 'message':
      return change.message.chatId;
    default:
      return change.chatId;
  }
};

/**
 * The single merge used by socket events and sync pages on every device. It is
 * commutative and idempotent: any order, with duplicates, gives the same state.
 */
export const applyChanges = (state: DeviceState, changes: readonly Change[]): DeviceState => {
  const drafts = new Map<number, Draft>();
  let blocks = state.blocks;
  let settings = state.settings;
  for (const change of changes) {
    if (change.type === 'settings') {
      settings = newer(settings, { hideLastSeen: change.hideLastSeen, rev: change.rev });
      continue;
    }
    if (change.type === 'block') {
      const next = newer(blocks[change.userId] ?? null, {
        blocked: change.blocked,
        rev: change.rev,
      });
      blocks = { ...blocks, [change.userId]: next };
      continue;
    }
    const chatId = chatIdOf(change);
    const draft = drafts.get(chatId) ?? draftOf(state.chats[chatId] ?? emptySlot);
    applyToSlot(draft, change);
    drafts.set(chatId, draft);
  }
  const chats = { ...state.chats, ...Object.fromEntries(drafts) };
  return { ...state, blocks, settings, chats };
};

export type SyncOutcome =
  | { readonly kind: 'reset' }
  | { readonly kind: 'applied'; readonly state: DeviceState; readonly hasMore: boolean };

/** The cursor moves only here: socket events never advance it. */
export const applySyncPage = (state: DeviceState, page: SyncPage): SyncOutcome => {
  if (page.reset) return { kind: 'reset' };
  const merged = applyChanges(state, page.changes);
  return {
    kind: 'applied',
    state: { ...merged, cursor: Math.max(state.cursor, page.cursor) },
    hasMore: page.hasMore,
  };
};

/** Records that a contiguous history page starting at `fromSeq` has been loaded. */
export const extendWindow = (state: DeviceState, chatId: number, fromSeq: number): DeviceState => {
  const slot = state.chats[chatId] ?? emptySlot;
  const windowStart = Math.min(slot.windowStart ?? fromSeq, fromSeq);
  return { ...state, chats: { ...state.chats, [chatId]: { ...slot, windowStart } } };
};

/** Chats whose membership started over since `before`: their cached history has holes. */
export const rejoinedChats = (before: DeviceState, after: DeviceState): readonly number[] =>
  Object.entries(after.chats).flatMap(([key, slot]) => {
    const previous = before.chats[Number(key)]?.self;
    const restarted = previous && slot.self && slot.self.joinedSeq !== previous.joinedSeq;
    return restarted ? [Number(key)] : [];
  });

/** Forgets the cached messages of a chat; the next history page fills them again. */
export const dropHistory = (state: DeviceState, chatId: number): DeviceState => {
  const slot = state.chats[chatId];
  if (slot === undefined) return state;
  const empty = { ...slot, messages: {}, myReactions: {}, windowStart: null };
  return { ...state, chats: { ...state.chats, [chatId]: empty } };
};
