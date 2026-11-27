import type { ChangeOf } from '../schemas/changes';
import type { Chat, Message, Self } from '../schemas/entities';

export interface ChatSlot {
  readonly chat: Chat | null;
  readonly self: Self | null;
  /** Membership rev at the latest removal; the chat shows only if `self.rev` is newer. */
  readonly removedRev: number;
  readonly lastSeq: number;
  /** Oldest seq of the contiguous history this device holds; null until a page loads. */
  readonly windowStart: number | null;
  readonly messages: Readonly<Record<number, Message>>;
  readonly hidden: Readonly<Record<number, true>>;
  readonly myReactions: Readonly<Record<number, { emoji: string | null; rev: number }>>;
  readonly readers: Readonly<Record<number, number>>;
  readonly delivery: Omit<ChangeOf<'delivery'>, 'type' | 'chatId'> | null;
  readonly unread: Omit<ChangeOf<'unread'>, 'type' | 'chatId'> | null;
}

export interface DeviceState {
  readonly userId: number;
  readonly cursor: number;
  readonly chats: Readonly<Record<number, ChatSlot>>;
  readonly blocks: Readonly<Record<number, { blocked: boolean; rev: number }>>;
  readonly settings: { readonly hideLastSeen: boolean; readonly rev: number } | null;
}

export const emptySlot: ChatSlot = Object.freeze({
  chat: null,
  self: null,
  removedRev: 0,
  lastSeq: 0,
  windowStart: null,
  messages: {},
  hidden: {},
  myReactions: {},
  readers: {},
  delivery: null,
  unread: null,
});

export const emptyState = (userId: number): DeviceState => ({
  userId,
  cursor: 0,
  chats: {},
  blocks: {},
  settings: null,
});
