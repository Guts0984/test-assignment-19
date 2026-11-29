import type { Message } from '../schemas/entities';
import type { ChatSlot } from './state';

/** Entity rule: the higher revision wins; equal revisions are the same server state. */
export const newer = <T extends { readonly rev: number }>(current: T | null, next: T): T =>
  current === null || next.rev > current.rev ? next : current;

const scrubQuote = (message: Message): Message =>
  message.replyTo === null || message.replyTo.snippet === null
    ? message
    : { ...message, replyTo: { ...message.replyTo, snippet: null } };

/** Live events carry only the seq of a quote; sync pages show what the viewer may see. */
const addsQuote = (current: Message, incoming: Message): boolean =>
  (current.replyTo?.snippet === null && typeof incoming.replyTo?.snippet === 'string') ||
  (current.replyTo?.senderId === null && typeof incoming.replyTo?.senderId === 'number');

/**
 * Stores a message and erases quotes of deleted messages, whichever arrives first,
 * so deleted text does not survive on the device.
 */
export const putMessage = (messages: Record<number, Message>, incoming: Message): void => {
  const current = messages[incoming.seq];
  if (current !== undefined && current.rev > incoming.rev) return;
  if (current?.rev === incoming.rev && !addsQuote(current, incoming)) return;
  const quoted = incoming.replyTo === null ? undefined : messages[incoming.replyTo.seq];
  messages[incoming.seq] = quoted?.state === 'deleted' ? scrubQuote(incoming) : incoming;
  if (incoming.state !== 'deleted') return;
  for (const other of Object.values(messages)) {
    if (other.replyTo?.seq === incoming.seq) messages[other.seq] = scrubQuote(other);
  }
};

/** Componentwise maximum: both watermarks only ever grow on the server. */
export const mergeDelivery = (
  current: ChatSlot['delivery'],
  next: NonNullable<ChatSlot['delivery']>,
): NonNullable<ChatSlot['delivery']> => {
  if (current === null) return next;
  const top = next.topSeq > current.topSeq ? next : current;
  return {
    topSeq: top.topSeq,
    topUserId: top.topUserId,
    secondSeq: Math.max(current.secondSeq, next.secondSeq),
  };
};

export const mergeUnread = (
  current: ChatSlot['unread'],
  next: NonNullable<ChatSlot['unread']>,
): NonNullable<ChatSlot['unread']> => {
  if (current === null || next.at > current.at) return next;
  if (next.at < current.at) return current;
  // Same position: the marker and the last seq only grow, so the larger is newer.
  if (next.upToSeq !== current.upToSeq) return next.upToSeq > current.upToSeq ? next : current;
  if (next.readUpTo !== current.readUpTo) return next.readUpTo > current.readUpTo ? next : current;
  return next.count < current.count ? next : current;
};
