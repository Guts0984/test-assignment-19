import { isInHistory } from '../permissions/chat';
import type { Message } from '../schemas/entities';
import { isUnread, type UnreadViewer } from '../unread/unread';
import type { ChatSlot, DeviceState } from './state';

type VisibleSlot = ChatSlot & {
  readonly chat: NonNullable<ChatSlot['chat']>;
  readonly self: NonNullable<ChatSlot['self']>;
};

export const isVisibleSlot = (slot: ChatSlot): slot is VisibleSlot =>
  slot.chat !== null && slot.self !== null && slot.self.rev > slot.removedRev;

export const blockedSenders = (state: DeviceState): ReadonlySet<number> =>
  new Set(
    Object.entries(state.blocks)
      .filter(([, block]) => block.blocked)
      .map(([userId]) => Number(userId)),
  );

/** Messages the device shows, in server order. */
export const visibleMessages = (state: DeviceState, chatId: number): readonly Message[] => {
  const slot = state.chats[chatId];
  if (slot === undefined || !isVisibleSlot(slot)) return [];
  return Object.values(slot.messages)
    .filter(
      (message) =>
        isInHistory(message.seq, slot.self.historyFromSeq) &&
        slot.hidden[message.seq] !== true &&
        (slot.windowStart === null || message.seq >= slot.windowStart),
    )
    .sort((a, b) => a.seq - b.seq);
};

const viewerOf = (state: DeviceState, slot: VisibleSlot, readUpTo: number): UnreadViewer => ({
  userId: state.userId,
  readUpTo,
  historyFromSeq: slot.self.historyFromSeq,
  blockedSenders: blockedSenders(state),
  hiddenSeqs: new Set(Object.keys(slot.hidden).map(Number)),
});

/**
 * The server count plus the unread messages that arrived after it, taken while the
 * seqs are contiguous.
 */
export const chatUnread = (state: DeviceState, chatId: number): number => {
  const slot = state.chats[chatId];
  if (slot === undefined || !isVisibleSlot(slot)) return 0;
  const base = slot.unread ?? { count: 0, upToSeq: slot.self.historyFromSeq, readUpTo: 0 };
  const viewer = viewerOf(state, slot, base.readUpTo);
  let count = base.count;
  for (let seq = base.upToSeq + 1; seq <= slot.lastSeq; seq += 1) {
    const message = slot.messages[seq];
    if (message === undefined) break;
    const deleted = message.state === 'deleted';
    if (isUnread({ seq, senderId: message.senderId, deleted }, viewer)) count += 1;
  }
  return count;
};

export const totalUnread = (state: DeviceState): number =>
  Object.keys(state.chats).reduce((sum, id) => sum + chatUnread(state, Number(id)), 0);

/** True when socket events skipped something and the device should sync. */
export const hasGap = (state: DeviceState, chatId: number): boolean => {
  const slot = state.chats[chatId];
  if (slot === undefined) return false;
  if (slot.chat === null || slot.self === null) return true;
  for (let seq = (slot.unread?.upToSeq ?? slot.lastSeq) + 1; seq <= slot.lastSeq; seq += 1) {
    if (slot.messages[seq] === undefined) return true;
  }
  return false;
};

/** The embedded snippet is only a fallback; what is quoted follows the quoted message. */
const comparableQuote = (slot: ChatSlot, message: Message) => {
  if (message.replyTo === null) return null;
  const quoted = slot.messages[message.replyTo.seq];
  // The sender is only in copies made for one viewer, so it is not compared.
  return { seq: message.replyTo.seq, deleted: quoted?.state === 'deleted' };
};

/** Canonical view used to compare devices with each other and with the server. */
export const snapshot = (state: DeviceState) =>
  Object.entries(state.chats)
    .flatMap(([key, slot]) => {
      if (!isVisibleSlot(slot)) return [];
      const chatId = Number(key);
      return [
        {
          chatId,
          // `lastSeq` moves without a chat revision, so the tracked maximum is authoritative.
          chat: { ...slot.chat, lastSeq: slot.lastSeq },
          self: slot.self,
          lastSeq: slot.lastSeq,
          unread: chatUnread(state, chatId),
          readUpTo: slot.unread?.readUpTo ?? 0,
          messages: visibleMessages(state, chatId).map((message) => ({
            ...message,
            replyTo: comparableQuote(slot, message),
            myReaction:
              message.state === 'deleted' ? null : (slot.myReactions[message.seq]?.emoji ?? null),
          })),
        },
      ];
    })
    .sort((a, b) => a.chatId - b.chatId);
