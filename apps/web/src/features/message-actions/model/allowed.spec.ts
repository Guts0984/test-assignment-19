import type { Message } from '@messenger/shared/schemas/entities';
import { describe, expect, it } from 'vitest';
import { messageActions, type Viewer } from './allowed';

const now = Date.parse('2026-01-10T00:00:00Z');
const message = (senderId: number, ageHours = 1, extra: Partial<Message> = {}) =>
  ({
    senderId,
    state: 'active',
    forwardedFrom: null,
    createdAt: new Date(now - ageHours * 3_600_000).toISOString(),
    ...extra,
  }) as Message;
const viewer = (extra: Partial<Viewer> = {}): Viewer => ({
  userId: 1,
  role: 'member',
  chatType: 'group',
  authorRole: 'member',
  pinned: false,
  showsReaders: true,
  ...extra,
});

describe('message actions', () => {
  it('offers the author edit and deletion for everyone within 48 hours only', () => {
    expect(messageActions(message(1, 47), viewer(), now)).toEqual(
      expect.arrayContaining(['edit', 'deleteForEveryone', 'readers']),
    );
    const late = messageActions(message(1, 49), viewer(), now);
    expect(late).toContain('edit');
    expect(late).not.toContain('deleteForEveryone');
  });

  it('offers a member nothing over others` messages, and no pinning', () => {
    const actions = messageActions(message(2), viewer(), now);
    expect(actions).toEqual(['reply', 'react', 'forward', 'report', 'deleteForMe']);
  });

  it('lets moderators delete and pin, but admins not delete the owner`s', () => {
    const admin = viewer({ role: 'admin' });
    expect(messageActions(message(2, 500), admin, now)).toContain('deleteForEveryone');
    const owners = { ...admin, authorRole: 'owner' as const };
    expect(messageActions(message(2), owners, now)).not.toContain('deleteForEveryone');
    expect(messageActions(message(2), { ...admin, pinned: true }, now)).toContain('unpin');
  });

  it('offers only deleting for oneself on a tombstone, and no edit of forwards', () => {
    expect(messageActions(message(1, 1, { state: 'deleted' }), viewer(), now)).toEqual([
      'deleteForMe',
    ]);
    const forwarded = message(1, 1, { forwardedFrom: { userId: 3, username: 'c' } });
    expect(messageActions(forwarded, viewer(), now)).not.toContain('edit');
  });
});
