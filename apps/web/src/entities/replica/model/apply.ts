import type { Change } from '@messenger/shared/schemas/changes';
import type { Message } from '@messenger/shared/schemas/entities';
import { applyChanges, dropHistory, rejoinedChats } from '@messenger/shared/sync/merge';
import type { ChatSlot, DeviceState } from '@messenger/shared/sync/state';

/** Messages kept per chat on the device; older ones are loaded again when needed. */
export const WINDOW_LIMIT = 300;

const trimSlot = (slot: ChatSlot, limit: number): ChatSlot => {
  const seqs = Object.keys(slot.messages).map(Number);
  if (seqs.length <= limit) return slot;
  const kept = seqs.sort((a, b) => a - b).slice(-limit);
  const lowest = kept[0] ?? 0;
  const messages = Object.fromEntries(kept.map((seq) => [seq, slot.messages[seq]]));
  return {
    ...slot,
    messages: messages as ChatSlot['messages'],
    windowStart: Math.max(slot.windowStart ?? lowest, lowest),
  };
};

/**
 * One step of the replica, identical in memory and on disk: the shared merge, then a
 * fresh history for chats that were rejoined, then trimming.
 */
export const step = (
  state: DeviceState,
  changes: readonly Change[],
  limit = WINDOW_LIMIT,
): DeviceState => {
  const merged = applyChanges(state, changes);
  const fresh = rejoinedChats(state, merged).reduce(dropHistory, merged);
  const touched = Object.entries(fresh.chats).filter(
    ([id, slot]) => state.chats[Number(id)] !== slot,
  );
  const trimmed = touched.map(([id, slot]) => [id, trimSlot(slot, limit)] as const);
  return { ...fresh, chats: { ...fresh.chats, ...Object.fromEntries(trimmed) } };
};

/** Newer versions of messages the device does not keep, by `chatId:seq`. */
export type Outside = Readonly<Record<string, Message>>;

export const OUTSIDE_LIMIT = 500;

/**
 * Older history on screen comes from pages fetched earlier. An edit, deletion or
 * reaction below the kept window is remembered here, in memory only, so that those
 * pages do not go on showing what has changed. The oldest entries are dropped.
 */
export const outsideUpdates = (
  before: Outside,
  changes: readonly Change[],
  state: DeviceState,
  limit = OUTSIDE_LIMIT,
): Outside => {
  const next = new Map(Object.entries(before));
  for (const change of changes) {
    if (change.type !== 'message') continue;
    const { chatId, seq, rev } = change.message;
    const key = `${chatId}:${seq}`;
    if (state.chats[chatId]?.messages[seq] || (next.get(key)?.rev ?? 0) >= rev) continue;
    next.delete(key);
    next.set(key, change.message);
  }
  return Object.fromEntries([...next].slice(-limit));
};

export const chatIdsOf = (changes: readonly Change[]): readonly number[] => [
  ...new Set(
    changes.flatMap((change) => {
      switch (change.type) {
        case 'block':
        case 'settings':
          return [];
        case 'chat':
          return [change.chat.id];
        case 'self':
          return [change.self.chatId];
        case 'message':
          return [change.message.chatId];
        default:
          return [change.chatId];
      }
    }),
  ),
];
