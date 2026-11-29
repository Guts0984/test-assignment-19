import type { Message } from '@messenger/shared/schemas/entities';
import type { ChatSlot, DeviceState } from '@messenger/shared/sync/state';
import { chatUnread, isVisibleSlot, visibleMessages } from '@messenger/shared/sync/view';
import { isMuted } from '@messenger/shared/permissions/chat';

export interface ChatSummary {
  readonly chatId: number;
  readonly title: string;
  readonly type: 'direct' | 'group';
  readonly peerId: number | null;
  readonly photoFileId: number | null;
  readonly last: Message | null;
  readonly unread: number;
  readonly muted: boolean;
}

export const chatTitle = (slot: ChatSlot | undefined): string =>
  slot?.chat?.title ?? slot?.chat?.peer?.username ?? 'Chat';

export const slotMuted = (slot: ChatSlot, now: number): boolean =>
  slot.self !== null &&
  isMuted(
    {
      mutedForever: slot.self.mutedForever,
      mutedUntil: slot.self.mutedUntil ? new Date(slot.self.mutedUntil) : null,
    },
    new Date(now),
  );

/** The device's chats, latest activity first. */
export const chatSummaries = (state: DeviceState, now: number): readonly ChatSummary[] =>
  Object.entries(state.chats)
    .flatMap(([key, slot]) => {
      if (!isVisibleSlot(slot)) return [];
      const chatId = Number(key);
      return [
        {
          chatId,
          title: chatTitle(slot),
          type: slot.chat.type,
          peerId: slot.chat.peer?.userId ?? null,
          photoFileId: slot.chat.photoFileId,
          last: visibleMessages(state, chatId).at(-1) ?? null,
          unread: chatUnread(state, chatId),
          muted: slotMuted(slot, now),
        },
      ];
    })
    .sort(
      (a, b) =>
        (b.last?.createdAt ?? '').localeCompare(a.last?.createdAt ?? '') || b.chatId - a.chatId,
    );

export const previewText = (message: Message | null): string => {
  if (!message) return 'No messages yet';
  if (message.state === 'deleted') return 'Message deleted';
  return message.text ?? 'Attachment';
};
