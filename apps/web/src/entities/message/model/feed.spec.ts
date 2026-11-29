import type { Message } from '@messenger/shared/schemas/entities';
import { emptySlot } from '@messenger/shared/sync/state';
import { describe, expect, it } from 'vitest';
import { mergeFeed, quoteText } from './feed';

const message = (seq: number, rev = 1, extra: Partial<Message> = {}) =>
  ({ seq, rev, text: `${seq}:${rev}`, state: 'active', replyTo: null, ...extra }) as Message;
const slot = (messages: Message[], extra: object = {}) => ({
  ...emptySlot,
  messages: Object.fromEntries(messages.map((m) => [m.seq, m])),
  ...extra,
});
const seqs = (list: readonly Message[]) => list.map((m) => `${m.seq}:${m.rev}`);

describe('feed', () => {
  const pages = [message(5, 2), message(6)];

  it('takes the newer revision from either side and appends live messages at the end', () => {
    const live = slot([message(5, 1), message(6, 3), message(7), message(2)]);
    expect(seqs(mergeFeed({ pages, slot: live, atEnd: true }))).toEqual(['5:2', '6:3', '7:1']);
    expect(seqs(mergeFeed({ pages, slot: live, atEnd: false }))).toEqual(['5:2', '6:3']);
  });

  it('shows what changed below the kept window, never something older', () => {
    const old = [message(5, 2, { chatId: 1 }), message(6, 4, { chatId: 1 })];
    const outside = {
      '1:5': message(5, 3, { chatId: 1, state: 'deleted', text: null }),
      '1:6': message(6, 1, { chatId: 1 }),
      '2:5': message(5, 9, { chatId: 2 }),
    };
    const shown = mergeFeed({ pages: old, slot: slot([]), atEnd: false, outside });
    expect(seqs(shown)).toEqual(['5:3', '6:4']);
    expect(shown[0]?.text).toBeNull();
  });

  it('shows the device`s window without pages', () => {
    const live = slot([message(3), message(9), message(8)], { windowStart: 8 });
    expect(seqs(mergeFeed({ pages: [], slot: live, atEnd: true }))).toEqual(['8:1', '9:1']);
  });

  it('drops hidden messages and history before the join', () => {
    const live = slot([], {
      hidden: { 6: true },
      self: { historyFromSeq: 4 },
    });
    const all = [message(4), ...pages];
    expect(seqs(mergeFeed({ pages: all, slot: live, atEnd: true }))).toEqual(['5:2']);
  });

  it('quotes what the device knows now', () => {
    const reply = message(9, 1, {
      replyTo: { seq: 5, senderId: 1, senderName: 'a', snippet: 'old' },
    });
    expect(quoteText(reply, new Map())).toBe('old');
    expect(quoteText(reply, new Map([[5, message(5, 2)]]))).toBe('5:2');
    const gone = message(5, 3, { state: 'deleted', text: null });
    expect(quoteText(reply, new Map([[5, gone]]))).toBe('Deleted message');
  });
});
