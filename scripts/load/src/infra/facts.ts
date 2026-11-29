import type { DeviceState } from '@messenger/shared/sync/state';
import { snapshot } from '@messenger/shared/sync/view';
import type { ChatFacts } from '../domain/compare';

/** The device's view in the same form as the server's truth. */
export const deviceFacts = (state: DeviceState): readonly ChatFacts[] =>
  snapshot(state).map((chat) => ({
    chatId: chat.chatId,
    lastSeq: chat.lastSeq,
    unread: chat.unread,
    readUpTo: chat.readUpTo,
    messages: chat.messages.map((m) => ({
      seq: m.seq,
      senderId: m.senderId,
      state: m.state,
      version: m.version,
      text: m.text,
      reactions: Object.entries(m.reactions).sort(),
      myReaction: m.myReaction,
    })),
  }));
