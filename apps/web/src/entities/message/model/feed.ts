import type { Message } from '@messenger/shared/schemas/entities';
import type { ChatSlot } from '@messenger/shared/sync/state';

export interface FeedSource {
  /** Messages of the loaded history pages. */
  readonly pages: readonly Message[];
  readonly slot: ChatSlot | undefined;
  /** The pages reach the newest message, so live ones follow them. */
  readonly atEnd: boolean;
  /** Newer versions of messages the device does not keep, by `chatId:seq`. */
  readonly outside?: Readonly<Record<string, Message>>;
}

/**
 * What the feed shows: history pages, overridden by newer revisions from the replica,
 * followed by live messages. Without pages (offline) the replica's window is shown.
 */
export const mergeFeed = ({ pages, slot, atEnd, outside = {} }: FeedSource): readonly Message[] => {
  const current = (message: Message): Message => {
    const changed = outside[`${message.chatId}:${message.seq}`];
    return changed && changed.rev > message.rev ? changed : message;
  };
  const bySeq = new Map(pages.map((message) => [message.seq, current(message)]));
  const live = Object.values(slot?.messages ?? {});
  const last = pages.reduce((most, message) => Math.max(most, message.seq), 0);
  const floor = pages.length === 0 ? (slot?.windowStart ?? 0) : 0;
  for (const message of live) {
    const shown = bySeq.get(message.seq);
    if (shown) {
      if (message.rev > shown.rev) bySeq.set(message.seq, message);
    } else if (pages.length === 0 ? message.seq >= floor : atEnd && message.seq > last) {
      bySeq.set(message.seq, message);
    }
  }
  const from = slot?.self?.historyFromSeq ?? 0;
  return [...bySeq.values()]
    .filter((message) => message.seq > from && slot?.hidden[message.seq] !== true)
    .sort((a, b) => a.seq - b.seq);
};

/** The quoted text to show: from the quoted message when the device has it. */
export const quoteText = (message: Message, held: ReadonlyMap<number, Message>): string => {
  const quote = message.replyTo;
  if (!quote) return '';
  const target = held.get(quote.seq);
  if (target) {
    if (target.state === 'deleted') return 'Deleted message';
    return target.text ?? 'Attachment';
  }
  return quote.snippet ?? 'Earlier message';
};
