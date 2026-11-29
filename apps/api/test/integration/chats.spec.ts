import type { ChatList, ChatView } from '@messenger/shared/schemas/api/chats';
import type { Message } from '@messenger/shared/schemas/entities';
import { describe, expect, it } from 'vitest';
import {
  createGroup,
  directChat,
  history,
  people,
  react,
  read,
  remove,
  send,
} from '../attacker/chats';
import { expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack();
const trio = async () => (await people(stack(), 3)) as [Device, Device, Device];
const list = async (device: Device, query = '') =>
  expectStatus<ChatList>(await device.api.get(`/api/chats${query}`), 200);

describe('messages', () => {
  it('replies, mentions members only, reacts one per user, and pins', async () => {
    const [a, b, outsider] = await trio();
    const chatId = await createGroup(a, [b]);
    const first = await send(
      a,
      chatId,
      `  hi @${b.user.username} and @${outsider.user.username}  `,
    );
    expect(first.text).toBe(`hi @${b.user.username} and @${outsider.user.username}`);
    expect(first.mentions).toEqual([b.user.id]);
    const reply = await send(b, chatId, { text: 'yo', replyToSeq: first.seq });
    expect(reply.replyTo).toMatchObject({ seq: first.seq, senderId: a.user.id });

    await react(a, chatId, 1, '👍');
    await react(b, chatId, 1, '👍');
    await react(b, chatId, 1, '🔥');
    const reacted = expectStatus<{ message: Message }>(await react(b, chatId, 1, '🔥'), 200);
    expect(reacted.message.reactions).toEqual({ '👍': 1, '🔥': 1 });
    expectError(await react(b, chatId, 1, '🦄'), 400, 'VALIDATION_FAILED');
    expectStatus(await b.api.del(`/api/chats/${chatId}/messages/1/reaction`), 200);
    expect((await history(a, chatId))[0]?.reactions).toEqual({ '👍': 1 });

    expectStatus(await a.api.put(`/api/chats/${chatId}/pins/1`), 204);
    const view = expectStatus<ChatView>(await b.api.get(`/api/chats/${chatId}`), 200);
    expect(view.chat.pinnedSeqs).toEqual([1]);
    await assertInvariants(stack());
  });

  it('pages history both ways without gaps', async () => {
    const [a, b] = await trio();
    const chatId = await createGroup(a, [b]);
    for (let n = 1; n <= 19; n += 1) await send(a, chatId, `${n}`);
    await remove(b, chatId, 10, 'me');
    const seqs = async (query: string) => (await history(b, chatId, query)).map((m) => m.seq);
    expect(await seqs('?limit=5')).toEqual([15, 16, 17, 18, 19]);
    expect(await seqs('?limit=5&before=12')).toEqual([6, 7, 8, 9, 11]);
    expect(await seqs('?limit=5&after=8')).toEqual([9, 11, 12, 13, 14]);
    expect(await seqs('?limit=4&around=10')).toEqual([8, 9, 11, 12]);
    const end = await b.api.get(`/api/chats/${chatId}/messages?limit=5&before=6`);
    expect(end.body).toMatchObject({ hasMoreBefore: false, hasMoreAfter: true });
    const both = '?before=3&after=1';
    expectError(await b.api.get(`/api/chats/${chatId}/messages${both}`), 400);
  });

  it('returns the same group and direct chat to retries', async () => {
    const [a, b] = await trio();
    expect(await directChat(a, b)).toBe(await directChat(b, a));
    const body = { requestId: crypto.randomUUID(), title: 'once', memberIds: [b.user.id] };
    const replies = await Promise.all([1, 2, 3].map(() => a.api.post('/api/chats/groups', body)));
    expect(new Set(replies.map((r) => expectStatus<ChatView>(r, 200).chat.id)).size).toBe(1);
    expectError(await a.api.post('/api/chats/direct', { userId: a.user.id }), 400);
  });
});

describe('chat list', () => {
  it('orders by activity with the last visible message, unread and the total', async () => {
    const [me, a, b] = await trio();
    const older = await createGroup(a, [me], { title: 'older' });
    const newer = await createGroup(b, [me], { title: 'newer' });
    await send(a, older, 'one');
    await send(b, newer, 'two');
    await send(b, newer, 'three');
    await send(me, older, 'mine');
    await remove(me, older, 2, 'me');
    const all = await list(me);
    expect(all.chats.map((c) => [c.chat.id, c.unread, c.lastMessage?.text])).toEqual([
      [older, 1, 'one'],
      [newer, 2, 'three'],
    ]);
    expect(all.totalUnread).toBe(3);
    const first = await list(me, '?limit=1');
    const second = await list(me, `?limit=1&cursor=${first.nextCursor}`);
    expect([...first.chats, ...second.chats].map((c) => c.chat.id)).toEqual([older, newer]);
    expect(second.nextCursor).toBeNull();
    await assertInvariants(stack());
  });
});

describe('who read a message', () => {
  const readers = (device: Device, chatId: number, seq: number) =>
    device.api.get(`/api/chats/${chatId}/messages/${seq}/readers`);

  it('lists readers who were there, in chats up to the limit', async () => {
    const [a, b, late] = await trio();
    const chatId = await createGroup(a, [b], { historyVisible: true });
    await send(a, chatId, 'read me');
    expect((await readers(a, chatId, 1)).body).toEqual({ readers: [] });
    await read(b, chatId, 1);
    expectStatus(
      await a.api.post(`/api/chats/${chatId}/members`, { userIds: [late.user.id] }),
      204,
    );
    expect((await readers(a, chatId, 1)).body).toEqual({
      readers: [{ userId: b.user.id, username: b.user.username }],
    });
  });

  it.each([
    [50, 200],
    [51, 403],
  ])('in a group of %d answers %d', async (size, status) => {
    const [owner] = await trio();
    const others = await Promise.all(
      Array.from({ length: size - 1 }, async () => {
        const [person] = await people(stack(), 1);
        return person as Device;
      }),
    );
    const chatId = await createGroup(owner, others);
    await send(owner, chatId, 'x');
    expect((await readers(owner, chatId, 1)).status).toBe(status);
    await read(others[0] as Device, chatId, 1);
    const events = await stack().db.changeEvent.count({ where: { chatId, kind: 'read' } });
    expect(events).toBe(size <= 50 ? 1 : 0);
  });
});
