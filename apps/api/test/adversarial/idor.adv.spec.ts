import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import {
  createGroup,
  directChat,
  people,
  PNG,
  removeMember,
  send,
  sendRaw,
  uploadId,
} from '../attacker/chats';
import { expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack();

describe('INV-12: another chat cannot be reached', () => {
  it('by seq, id guessing, search, file, forward, reply, report or any write', async () => {
    const [alice, bob, spy] = (await people(stack(), 3)) as [Device, Device, Device];
    const secret = await createGroup(alice, [bob], { title: 'vault' });
    const own = await createGroup(spy, []);
    const fileId = await uploadId(alice, PNG, 'vault.png');
    const message = await send(alice, secret, { text: 'vaultword', attachmentIds: [fileId] });
    const pending = await uploadId(alice, PNG, 'pending.png');
    const link = expectStatus<{ url: string }>(
      await alice.api.post(`/api/files/${fileId}/link`, {}),
      200,
    );
    const base = `/api/chats/${secret}`;
    const one = `${base}/messages/${message.seq}`;
    const attempts: [string, string, unknown?][] = [
      ['GET', base],
      ['PATCH', base, { title: 'x' }],
      ['GET', `${base}/messages`],
      ['GET', `${base}/messages?around=1`],
      ['POST', `${base}/messages`, { clientMsgId: crypto.randomUUID(), text: 'in' }],
      ['PATCH', one, { text: 'x', version: 1 }],
      ['DELETE', `${one}?scope=everyone`],
      ['DELETE', `${one}?scope=me`],
      ['PUT', `${one}/reaction`, { emoji: '👍' }],
      ['DELETE', `${one}/reaction`],
      ['GET', `${one}/readers`],
      ['POST', `${base}/read`, { seq: 1 }],
      ['PUT', `${base}/pins/1`],
      ['DELETE', `${base}/pins/1`],
      ['PUT', `${base}/mute`, { duration: 'forever' }],
      ['DELETE', `${base}/mute`],
      ['GET', `${base}/members`],
      ['POST', `${base}/members`, { userIds: [spy.user.id] }],
      ['DELETE', `${base}/members/${bob.user.id}`],
      ['PUT', `${base}/members/${bob.user.id}/role`, { role: 'admin' }],
      ['POST', `${base}/owner`, { userId: spy.user.id }],
      ['POST', `${base}/leave`],
      ['GET', `${base}/invites`],
      ['DELETE', `${base}/invites/1`],
      ['GET', `/api/search?q=vaultword&chatId=${secret}`],
      ['POST', '/api/reports', { chatId: secret, seq: 1, reason: 'peek' }],
    ];
    const replies = await burst(attempts.length, async (n) => {
      const [method, path, body] = attempts[n] as [string, string, unknown?];
      return { path: `${method} ${path}`, reply: await spy.api.request(method, path, { body }) };
    });
    for (const { path, reply } of replies) {
      expect(reply.status, path).toBe(404);
      expectError(reply, 404);
      expect(reply.text).not.toContain('vault');
    }
    // A chat that does not exist answers exactly like one that is not yours.
    const missing = await spy.api.get('/api/chats/999999');
    expect(missing.text).toBe((await spy.api.get(base)).text);

    for (const reply of [
      await sendRaw(spy, own, { forwardFrom: { chatId: secret, seq: 1 } }),
      await sendRaw(spy, own, { text: 'q', replyToSeq: 7 }),
    ]) {
      expectError(reply, 404);
    }
    for (const id of [fileId, pending]) {
      expectError(await sendRaw(spy, own, { text: 'mine now', attachmentIds: [id] }), 400);
      expectError(await spy.api.post(`/api/files/${id}/link`, {}), 404, 'FILE_NOT_FOUND');
      expectError(await spy.api.patch(`/api/chats/${own}`, { photoFileId: id }), 400);
    }
    expectError(await spy.api.get(link.url), 403, 'FILE_LINK_INVALID');
    for (const channel of [
      '/api/search?q=vaultword',
      '/api/sync/bootstrap',
      '/api/sync?cursor=0',
      '/api/chats',
    ]) {
      expect((await spy.api.get(channel)).text, channel).not.toContain('vault');
    }
    await assertInvariants(stack());
  });

  it('forwards a copy without revealing the source, which survives its deletion', async () => {
    const [alice, bob, carol] = (await people(stack(), 3)) as [Device, Device, Device];
    const source = await createGroup(alice, [bob], { title: 'origin' });
    const target = await directChat(bob, carol);
    const fileId = await uploadId(alice, PNG, 'photo.png');
    await send(alice, source, { text: 'share me', attachmentIds: [fileId] });
    const copy = await send(bob, target, { forwardFrom: { chatId: source, seq: 1 } });
    expect(copy.forwardedFrom?.userId).toBe(alice.user.id);
    expect(copy.attachments[0]?.fileId).not.toBe(fileId);
    const seen = await carol.api.get(`/api/chats/${target}/messages`);
    expect(seen.text).not.toContain('origin');
    expect(seen.text).not.toContain(`"chatId":${source}`);
    expectError(await carol.api.post(`/api/files/${fileId}/link`, {}), 404);
    expectError(
      await bob.api.patch(`/api/chats/${target}/messages/${copy.seq}`, {
        text: 'forged',
        version: 1,
      }),
      409,
      'FORWARD_NOT_EDITABLE',
    );
    expectStatus(await alice.api.del(`/api/chats/${source}/messages/1?scope=everyone`), 204);
    const link = expectStatus<{ url: string }>(
      await carol.api.post(`/api/files/${copy.attachments[0]?.fileId}/link`, {}),
      200,
    );
    expect((await carol.api.get(link.url)).bytes).toEqual(PNG);
  });

  it('stays closed while membership changes underneath the requests', async () => {
    const [owner, flicker] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(owner, []);
    await send(owner, chatId, 'before');
    for (let round = 0; round < 10; round += 1) {
      await Promise.all([
        owner.api.post(`/api/chats/${chatId}/members`, { userIds: [flicker.user.id] }),
        flicker.api.get(`/api/chats/${chatId}/messages`),
        removeMember(owner, chatId, flicker),
        flicker.api.get('/api/sync?cursor=0'),
      ]);
      await removeMember(owner, chatId, flicker);
      expectError(await flicker.api.get(`/api/chats/${chatId}/messages`), 404);
    }
    await assertInvariants(stack(), { replay: false });
  });
});
