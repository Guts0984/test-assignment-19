import { describe, expect, it } from 'vitest';
import {
  createGroup,
  history,
  people,
  PNG,
  react,
  send,
  sendRaw,
  uploadId,
} from '../attacker/chats';
import { createHeadless } from '../attacker/device';
import { expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack();

describe('history before joining', () => {
  it('is unreachable through every channel when hidden', async () => {
    const [owner, late] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(owner, []);
    const fileId = await uploadId(owner, PNG, 'ancient.png');
    const old = await send(owner, chatId, { text: 'ancientsecret', attachmentIds: [fileId] });
    expectStatus(await owner.api.put(`/api/chats/${chatId}/pins/${old.seq}`), 204);
    expectStatus(
      await owner.api.post(`/api/chats/${chatId}/members`, { userIds: [late.user.id] }),
      204,
    );
    const quoting = await send(owner, chatId, { text: 'as I said', replyToSeq: old.seq });
    await react(owner, chatId, old.seq, '👍');
    await owner.api.patch(`/api/chats/${chatId}/messages/${old.seq}`, {
      text: 'ancientsecret!',
      version: 1,
    });
    const path = `/api/chats/${chatId}`;
    const bodies = [
      (await late.api.get(`${path}/messages`)).text,
      (await late.api.get(`${path}/messages?before=${old.seq + 1}`)).text,
      (await late.api.get(`${path}/messages?around=${old.seq}`)).text,
      (await late.api.get(`${path}/messages?after=0`)).text,
      (await late.api.get('/api/search?q=ancientsecret')).text,
      (await late.api.get('/api/sync/bootstrap')).text,
      (await late.api.get('/api/sync?cursor=0')).text,
      (await late.api.get('/api/chats')).text,
    ];
    for (const body of bodies) {
      expect(body).not.toContain('ancientsecret');
      expect(body).not.toContain('ancient.png');
    }
    for (const reply of [
      await late.api.get(`${path}/messages/${old.seq}/readers`),
      await react(late, chatId, old.seq, '👍'),
      await sendRaw(late, chatId, { text: 'quote', replyToSeq: old.seq }),
      await late.api.del(`${path}/messages/${old.seq}?scope=me`),
    ]) {
      expectError(reply, 404, 'MESSAGE_NOT_FOUND');
    }
    const other = await createGroup(late, []);
    const forwarded = await sendRaw(late, other, { forwardFrom: { chatId, seq: old.seq } });
    expectError(forwarded, 404, 'MESSAGE_NOT_FOUND');
    expectError(await late.api.post(`/api/files/${fileId}/link`, {}), 404, 'FILE_NOT_FOUND');
    const view = expectStatus<{ chat: { pinnedSeqs: number[] }; unread: number }>(
      await late.api.get(path),
      200,
    );
    expect(view.chat.pinnedSeqs).toEqual([]);
    expect(view.unread).toBe(1);
    const mine = (await history(late, chatId)).find((m) => m.seq === quoting.seq);
    expect(mine?.replyTo).toEqual({
      seq: old.seq,
      senderId: null,
      senderName: null,
      snippet: null,
    });
    await assertInvariants(stack());
  });

  it('is readable when the group shows it, and the switch is not retroactive', async () => {
    const [owner, open, closed] = (await people(stack(), 3)) as [Device, Device, Device];
    const chatId = await createGroup(owner, [], { historyVisible: true });
    await send(owner, chatId, 'welcome');
    const add = (who: Device) =>
      owner.api.post(`/api/chats/${chatId}/members`, { userIds: [who.user.id] });
    expectStatus(await add(open), 204);
    expectStatus(await owner.api.patch(`/api/chats/${chatId}`, { historyVisible: false }), 200);
    expectStatus(await add(closed), 204);
    expect((await history(open, chatId)).map((m) => m.text)).toEqual(['welcome']);
    expect(await history(closed, chatId)).toEqual([]);
    const device = createHeadless(open);
    await device.bootstrap();
    expect(device.totalUnread()).toBe(0);
    await assertInvariants(stack());
  });
});
