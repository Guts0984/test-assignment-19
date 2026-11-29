import type { Change } from '@messenger/shared/schemas/changes';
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
