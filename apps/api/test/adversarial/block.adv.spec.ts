import { describe, expect, it } from 'vitest';
import {
  createGroup,
  directChat,
  edit,
  history,
  people,
  react,
  read,
  remove,
  send,
  sendRaw,
} from '../attacker/chats';
import { expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';
import type { ChatView } from '@messenger/shared/schemas/api/chats';

const stack = useStack();
const view = async (device: Device, chatId: number) =>
  expectStatus<ChatView>(await device.api.get(`/api/chats/${chatId}`), 200);

describe('blocking', () => {
  it('closes the direct chat to every write from the blocked side, also racing sends', async () => {
    const [anna, boris] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await directChat(anna, boris);
    const mine = await send(boris, chatId, 'before');
    for (let round = 0; round < 20; round += 1) {
      await stack().clock.advance(11_000);
      expectStatus(await anna.api.del(`/api/blocks/${boris.user.id}`), 204);
      const [blocked] = await Promise.all([
        anna.api.put(`/api/blocks/${boris.user.id}`),
        sendRaw(boris, chatId, { text: 'racing' }),
        sendRaw(boris, chatId, { text: 'racing too' }),
      ]);
      expectStatus(blocked, 204);
      for (const reply of [
        await sendRaw(boris, chatId, { text: 'after' }),
        await edit(boris, chatId, mine.seq, 'edit'),
        await react(boris, chatId, mine.seq, '👍'),
        await boris.api.put(`/api/chats/${chatId}/pins/${mine.seq}`),
        await sendRaw(boris, chatId, { forwardFrom: { chatId, seq: mine.seq } }),
      ]) {
        expectError(reply, 403, 'CHAT_BLOCKED');
      }
      expectError(await sendRaw(anna, chatId, { text: 'me?' }), 403, 'BLOCKED_BY_YOU');
    }
    // Reading and erasing one's own words stay possible.
    expect((await history(boris, chatId)).length).toBeGreaterThan(0);
    expect((await remove(boris, chatId, mine.seq)).status).toBe(204);
    await stack().flushRedis();
    expectError(await sendRaw(boris, chatId, { text: 'flushed?' }), 403, 'CHAT_BLOCKED');
    await assertInvariants(stack(), { replay: false });
  });

  it('stops the blocked person from opening a chat or pulling the blocker into a group', async () => {
    const [anna, boris, carl] = (await people(stack(), 3)) as [Device, Device, Device];
    expectStatus(await anna.api.put(`/api/blocks/${boris.user.id}`), 204);
    expectError(
      await boris.api.post('/api/chats/direct', { userId: anna.user.id }),
      403,
      'CHAT_BLOCKED',
    );
    const group = await createGroup(boris, [carl]);
    expectError(
      await boris.api.post(`/api/chats/${group}/members`, { userIds: [anna.user.id] }),
      403,
      'CHAT_BLOCKED',
    );
    expectError(
      await boris.api.post('/api/chats/groups', {
        requestId: crypto.randomUUID(),
        title: 't',
        memberIds: [anna.user.id],
      }),
      403,
      'CHAT_BLOCKED',
    );
  });

  it('shows a blocked sender`s messages in groups without counting them', async () => {
    const [anna, boris, carl] = (await people(stack(), 3)) as [Device, Device, Device];
    const chatId = await createGroup(carl, [anna, boris]);
    await send(boris, chatId, 'one');
    await send(carl, chatId, 'two');
    expect((await view(anna, chatId)).unread).toBe(2);
    expectStatus(await anna.api.put(`/api/blocks/${boris.user.id}`), 204);
    await send(boris, chatId, 'three @' + anna.user.username);
    expect((await view(anna, chatId)).unread).toBe(1);
    expect((await history(anna, chatId)).map((m) => m.senderId)).toContain(boris.user.id);
    // The recount definition: unblocking counts them again.
    expectStatus(await anna.api.del(`/api/blocks/${boris.user.id}`), 204);
    expect((await view(anna, chatId)).unread).toBe(3);
    await assertInvariants(stack());
  });

  it('hides the blocker`s read markers from the blocked person', async () => {
    const [anna, boris] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await directChat(anna, boris);
    const message = await send(boris, chatId, 'seen?');
    expectStatus(await anna.api.put(`/api/blocks/${boris.user.id}`), 204);
    expectStatus(await read(anna, chatId, message.seq), 200);
    const readers = await boris.api.get(`/api/chats/${chatId}/messages/${message.seq}/readers`);
    expect(readers.body).toEqual({ readers: [] });
    expect((await boris.api.get('/api/sync?cursor=0')).text).not.toContain('"type":"read"');
    expect((await boris.api.get('/api/sync/bootstrap')).text).not.toContain('"type":"read"');
  });
});

describe('service ban in chats', () => {
  it('stops a banned user writing, also while sends are in flight', async () => {
    const [moderator, owner, target] = (await people(stack(), 3)) as [Device, Device, Device];
    await stack().db.user.update({ where: { id: moderator.user.id }, data: { isModerator: true } });
    const chatId = await createGroup(owner, [target]);
    const replies = await Promise.all([
      sendRaw(target, chatId, { text: 'a' }),
      moderator.api.put(`/api/moderation/users/${target.user.id}/ban`),
      sendRaw(target, chatId, { text: 'b' }),
      sendRaw(target, chatId, { text: 'c' }),
    ]);
    expectStatus(replies[1] as never, 204);
    for (const copy of [0, 1]) {
      const api = { ...target, api: target.api.on(stack().copies[copy]?.url ?? '') };
      expectError(await sendRaw(api, chatId, { text: 'banned' }), 403, 'ACCOUNT_BANNED');
    }
    // Earlier messages stay.
    expect((await history(owner, chatId)).length).toBeLessThanOrEqual(3);
    await assertInvariants(stack(), { replay: false });
  });
});
