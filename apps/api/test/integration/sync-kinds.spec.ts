import type { Bootstrap } from '@messenger/shared/schemas/api/messages';
import type { Change, SyncPage } from '@messenger/shared/schemas/changes';
import { describe, expect, it } from 'vitest';
import {
  createGroup,
  edit,
  people,
  react,
  read,
  remove,
  removeMember,
  send,
} from '../attacker/chats';
import { useStack } from '../attacker/use-stack';
import { expectStatus, signIn, type Device } from '../attacker/users';

const stack = useStack();

/** What a second device of `user` is told about one action. */
const changesFor = async (user: Device, act: () => Promise<unknown>): Promise<Change[]> => {
  const device = await signIn(stack(), user.user);
  const start = expectStatus<Bootstrap>(await device.api.get('/api/sync/bootstrap'), 200).cursor;
  await act();
  const page = expectStatus<SyncPage>(await device.api.get(`/api/sync?cursor=${start}`), 200);
  return page.changes;
};
const types = (changes: Change[]) => [...new Set(changes.map((c) => c.type))].sort();

describe('every kind of change reaches the feed', () => {
  it('delivers messages, edits, deletions, reactions, reads, membership and settings', async () => {
    const [me, other, third] = (await people(stack(), 3)) as [Device, Device, Device];
    const chatId = await createGroup(other, [me, third]);
    await send(other, chatId, 'one');
    const cases: [string, () => Promise<unknown>, string[]][] = [
      ['new message', () => send(other, chatId, 'two'), ['message', 'unread']],
      ['edit', () => edit(other, chatId, 2, 'two!'), ['message', 'unread']],
      ['reaction', () => react(other, chatId, 1, '👍'), ['message', 'unread']],
      ['own reaction', () => react(me, chatId, 1, '🔥'), ['message', 'myReaction', 'unread']],
      ['delete', () => remove(other, chatId, 2), ['message', 'unread']],
      ['delete for me', () => remove(me, chatId, 1, 'me'), ['message', 'messageHidden', 'unread']],
      ['own read', () => read(me, chatId, 2), ['unread']],
      ['peer read', () => read(third, chatId, 2), ['read', 'unread']],
      ['rename', () => other.api.patch(`/api/chats/${chatId}`, { title: 'n' }), ['chat', 'unread']],
      [
        'mute',
        () => me.api.put(`/api/chats/${chatId}/mute`, { duration: 'short' }),
        ['self', 'unread'],
      ],
      [
        'role',
        () => other.api.put(`/api/chats/${chatId}/members/${me.user.id}/role`, { role: 'admin' }),
        ['chat', 'self', 'unread'],
      ],
      ['member left', () => removeMember(other, chatId, third), ['chat', 'unread']],
      ['block', () => me.api.put(`/api/blocks/${third.user.id}`), ['block']],
      ['privacy', () => me.api.patch('/api/users/me', { hideLastSeen: true }), ['settings']],
      ['joined', () => createGroup(other, [me]), ['chat', 'self', 'unread']],
      ['removed', () => removeMember(other, chatId, me), ['chatRemoved']],
    ];
    for (const [name, act, expected] of cases) {
      const got = types(await changesFor(me, act));
      for (const type of expected) expect(got, name).toContain(type);
    }
    const quiet = await changesFor(me, () => send(other, chatId, 'not for me'));
    expect(quiet).toEqual([]);
  });
});
