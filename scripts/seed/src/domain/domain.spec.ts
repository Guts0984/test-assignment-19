import { describe, expect, it } from 'vitest';
import { apportion, buildChats } from './chats';
import { copyLine } from './copy-format';
import { chatMessages } from './messages';
import { PROFILES } from './profile';

const profile = PROFILES.small;
const anchor = new Date('2026-06-01T00:00:00Z');

describe('apportion', () => {
  it('gives every chat at least one message and sums exactly', () => {
    const shares = apportion(100, [1, 1, 1000, 0.001]);
    expect(shares.every((n) => n >= 1)).toBe(true);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('refuses fewer messages than chats', () => {
    expect(() => apportion(1, [1, 1])).toThrow();
  });
});

describe('chat plan', () => {
  const chats = buildChats(profile, 7);

  it('is deterministic and depends on the seed', () => {
    expect(buildChats(profile, 7)).toEqual(chats);
    expect(buildChats(profile, 8)).not.toEqual(chats);
  });

  it('has the profile volumes and contiguous message ids', () => {
    expect(chats.filter((c) => c.type === 'direct')).toHaveLength(profile.directChats);
    expect(chats.filter((c) => c.type === 'group')).toHaveLength(profile.groups);
    let offset = 0;
    for (const chat of chats) {
      expect(chat.idOffset).toBe(offset);
      offset += chat.messageCount;
      expect(new Set(chat.members).size).toBe(chat.members.length);
    }
    expect(offset).toBe(profile.messages);
  });

  it('never pairs the same two people twice', () => {
    const pairs = chats.filter((c) => c.type === 'direct').map((c) => c.members.join(':'));
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('generates the same messages for a chat every time, with unique client ids', () => {
    const chat = chats[3];
    if (chat === undefined) throw new Error('no chat');
    const first = [...chatMessages(chat, 7, anchor)];
    expect([...chatMessages(chat, 7, anchor)]).toEqual(first);
    expect(new Set(first.map((m) => m.clientMsgId)).size).toBe(first.length);
    expect(first.map((m) => m.seq)).toEqual(first.map((_, i) => i + 1));
  });
});

describe('copy format', () => {
  it('escapes delimiters, newlines and backslashes', () => {
    expect(copyLine(['a\tb\nc\\d', null, true, 5, new Date(0)])).toBe(
      'a\\tb\\nc\\\\d\t\\N\tt\t5\t1970-01-01T00:00:00.000Z\n',
    );
  });
});
