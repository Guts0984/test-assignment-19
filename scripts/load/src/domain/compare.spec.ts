import { describe, expect, it } from 'vitest';
import { compareChats, type ChatFacts, type MessageFacts } from './compare';

const message = (seq: number, patch: Partial<MessageFacts> = {}): MessageFacts => ({
  seq,
  senderId: 1,
  state: 'active',
  version: 1,
  text: `secret ${seq}`,
  reactions: [['👍', 2]],
  myReaction: null,
  ...patch,
});
const chat = (patch: Partial<ChatFacts> = {}): ChatFacts => ({
  chatId: 7,
  lastSeq: 2,
  unread: 1,
  readUpTo: 1,
  messages: [message(1), message(2)],
  ...patch,
});

describe('device comparison', () => {
  it('finds nothing between equal states', () => {
    expect(compareChats([chat()], [chat()])).toEqual([]);
  });

  it.each([
    ['a wrong counter', chat({ unread: 2 }), 'unread'],
    ['a stale read marker', chat({ readUpTo: 0 }), 'readUpTo'],
    ['a missing message', chat({ messages: [message(1)] }), '7:2 missing'],
    ['an extra message', chat({ messages: [message(1), message(2), message(3)] }), '7:3 extra'],
    ['a wrong order', chat({ messages: [message(2), message(1)] }), 'order'],
    ['a stale text', chat({ messages: [message(1), message(2, { text: 'old' })] }), 'text'],
    ['a lost delete', chat({ messages: [message(1), message(2, { state: 'deleted' })] }), 'state'],
    ['a lost reaction', chat({ messages: [message(1), message(2, { reactions: [] })] }), 'react'],
    [
      'a lost own reaction',
      chat({ messages: [message(1), message(2, { myReaction: '👍' })] }),
      'my',
    ],
  ])('reports %s', (_, device, expected) => {
    expect(compareChats([chat()], [device]).join()).toContain(expected);
  });

  it('reports missing and extra chats', () => {
    expect(compareChats([chat()], [chat({ chatId: 8 })])).toEqual([
      'chat 7 missing',
      'chat 8 extra',
    ]);
  });

  it('never repeats message texts', () => {
    const device = chat({ messages: [message(1), message(2, { text: 'secret other' })] });
    expect(compareChats([chat()], [device]).join()).not.toContain('secret');
  });
});
