import type { Message } from '@messenger/shared/schemas/entities';
import { emptySlot, emptyState } from '@messenger/shared/sync/state';
import { describe, expect, it } from 'vitest';
import { chatSummaries, previewText } from './list';

const slot = (id: number, at: string | null, removed = false) => ({
  ...emptySlot,
  chat: { id, title: `c${id}`, type: 'group', peer: null },
  self: { rev: 1, historyFromSeq: 0, mutedForever: id === 2, mutedUntil: null },
  removedRev: removed ? 1 : 0,
  messages: at ? { 1: { seq: 1, createdAt: at, state: 'active', text: 't', senderId: 9 } } : {},
});

describe('chat list', () => {
  it('orders by latest activity, marks mutes and leaves out removed chats', () => {
    const state = {
      ...emptyState(1),
      chats: {
        1: slot(1, '2026-01-01T00:00:00Z'),
        2: slot(2, '2026-02-01T00:00:00Z'),
        3: slot(3, null),
        4: slot(4, '2027-01-01T00:00:00Z', true),
      },
    } as never;
    const list = chatSummaries(state, Date.now());
    expect(list.map((c) => [c.chatId, c.muted])).toEqual([
      [2, true],
      [1, false],
      [3, false],
    ]);
  });

  it('summarises tombstones and attachments', () => {
    expect(previewText(null)).toBe('No messages yet');
    expect(previewText({ state: 'deleted' } as Message)).toBe('Message deleted');
    expect(previewText({ state: 'active', text: null } as Message)).toBe('Attachment');
  });
});
