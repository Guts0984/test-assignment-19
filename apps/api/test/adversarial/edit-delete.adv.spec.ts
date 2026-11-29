import { describe, expect, it } from 'vitest';
import {
  createGroup,
  directChat,
  edit,
  history,
  messagePath,
  people,
  react,
  remove,
  send,
  upload,
  uploadId,
  PNG,
} from '../attacker/chats';
import { createHeadless } from '../attacker/device';
import { codeOf, expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack({ env: { ACCESS_TOKEN_TTL_SECONDS: '8000000' } });
const trio = async () => (await people(stack(), 3)) as [Device, Device, Device];

describe('INV-5: edits and deletes never disagree', () => {
  it('ends deleted everywhere when an edit races the deletion', async () => {
    const [author, owner, watcher] = await trio();
    const chatId = await createGroup(owner, [author, watcher]);
    const devices = [author, owner, watcher].map((d) => createHeadless(d));
    await Promise.all(devices.map((d) => d.bootstrap()));
    for (let round = 0; round < 20; round += 1) {
      await stack().clock.advance(11_000);
      const message = await send(author, chatId, { text: `round ${round}` });
      const [edited, removed] = await Promise.all([
        edit(author, chatId, message.seq, 'edited in a race'),
        remove(round % 2 === 0 ? author : owner, chatId, message.seq),
        react(watcher, chatId, message.seq, '🔥'),
      ]);
      expect(removed.status).toBe(204);
      expect([200, 409]).toContain(edited.status);
      if (edited.status === 409) expect(codeOf(edited)).toBe('MESSAGE_DELETED');
      expectError(await edit(author, chatId, message.seq, 'again', 2), 409, 'MESSAGE_DELETED');
      await Promise.all(devices.map((d) => d.sync()));
      for (const device of devices) {
        const seen = device.snapshot()[0]?.messages.find((m) => m.seq === message.seq);
        expect(seen).toMatchObject({ state: 'deleted', text: null, reactions: {} });
      }
    }
    await assertInvariants(stack());
  });

  it('lets exactly one of two edits of the same version win', async () => {
    const [author, other, watcher] = await trio();
    const chatId = await createGroup(author, [other, watcher]);
    const device = createHeadless(watcher);
    await device.bootstrap();
    for (let round = 0; round < 20; round += 1) {
      await stack().clock.advance(11_000);
      const { seq } = await send(author, chatId, 'draft');
      const onSecond = { ...author, api: author.api.on(stack().copies[1]?.url ?? '') };
      const replies = await Promise.all([
        edit(author, chatId, seq, `first ${round}`),
        edit(onSecond, chatId, seq, `second ${round}`),
      ]);
      expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
      const loser = replies.find((r) => r.status === 409);
      expect(codeOf(loser as never)).toBe('VERSION_CONFLICT');
      const winner = replies[0].status === 200 ? `first ${round}` : `second ${round}`;
      await device.sync();
      const seen = device.snapshot()[0]?.messages.find((m) => m.seq === seq);
      expect(seen).toMatchObject({ text: winner, version: 2, state: 'edited' });
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('never lets an old version overwrite a newer one, but accepts a retried edit', async () => {
    const [author, other] = await trio();
    const chatId = await createGroup(author, [other]);
    const { seq } = await send(author, chatId, 'v1');
    expect((await edit(author, chatId, seq, 'v2', 1)).status).toBe(200);
    // The same request again, as after a lost response.
    expect((await edit(author, chatId, seq, 'v2', 1)).status).toBe(200);
    expect((await edit(author, chatId, seq, 'v3', 2)).status).toBe(200);
    expectError(await edit(author, chatId, seq, 'stale', 1), 409, 'VERSION_CONFLICT');
    expectError(await edit(author, chatId, seq, 'v2', 1), 409, 'VERSION_CONFLICT');
    expectError(await edit(author, chatId, seq, 'from the future', 99), 409, 'VERSION_CONFLICT');
    expectError(await edit(other, chatId, seq, 'not mine', 3), 403, 'NOT_ALLOWED');
    expect((await history(other, chatId))[0]).toMatchObject({ text: 'v3', version: 3 });
  });

  it('erases text, quotes, files and pins for everyone', async () => {
    const [author, other] = await trio();
    const chatId = await createGroup(author, [other]);
    const fileId = await uploadId(author, PNG, 'secret.png');
    const original = await send(author, chatId, { text: 'topsecretword', attachmentIds: [fileId] });
    const reply = await send(other, chatId, { text: 're', replyToSeq: original.seq });
    expect(reply.replyTo?.snippet).toBe('topsecretword');
    expectStatus(await author.api.put(`/api/chats/${chatId}/pins/${original.seq}`), 204);
    const stored = await stack().db.storedFile.findUniqueOrThrow({ where: { id: fileId } });
    const link = expectStatus<{ url: string }>(
      await other.api.post(`/api/files/${fileId}/link`, {}),
      200,
    );
    expect((await other.api.get(link.url)).status).toBe(200);
    expectStatus(await remove(author, chatId, original.seq), 204);
    expectStatus(await remove(author, chatId, original.seq), 204);
    expectError(await other.api.get(link.url), 404, 'FILE_NOT_FOUND');
    expectError(await author.api.post(`/api/files/${fileId}/link`, {}), 404);
    const page = await other.api.get(`/api/chats/${chatId}/messages`);
    const found = await other.api.get('/api/search?q=topsecretword');
    const synced = await other.api.get('/api/sync/bootstrap');
    for (const body of [page.text, found.text, synced.text]) {
      expect(body).not.toContain('topsecretword');
      expect(body).not.toContain('secret.png');
    }
    const dump = await stack().db.$queryRaw<{ all: string }[]>`
      SELECT coalesce((SELECT string_agg(to_jsonb(m)::text, '') FROM messages m), '') ||
             coalesce((SELECT string_agg(to_jsonb(f)::text, '') FROM files f), '') ||
             coalesce((SELECT string_agg(to_jsonb(e)::text, '') FROM change_events e), '') AS all`;
    expect(dump[0]?.all).not.toContain('topsecretword');
    // The object itself is removed by a job queued in the same transaction.
    const job = await stack().db.outboxJob.findFirst({ where: { type: 'fileDelete' } });
    expect(JSON.stringify(job?.payload)).toContain(stored.storageKey);
    expect((await upload(author, PNG)).status).toBe(201);
    await assertInvariants(stack());
  });
});

describe('delete window and roles', () => {
  const window = 48 * 3_600_000;

  it.each([
    [window - 1000, 204],
    [window, 403],
    [window + 1000, 403],
  ])('an author deleting after %d ms gets %d', async (age, status) => {
    await stack().clock.freeze(new Date('2026-08-01T00:00:00Z'));
    const [a, b] = await trio();
    const chatId = await directChat(a, b);
    const { seq } = await send(a, chatId, 'timed');
    await stack().clock.advance(age);
    const reply = await remove(a, chatId, seq);
    expect(reply.status, reply.text).toBe(status);
    if (status === 403) expectError(reply, 403, 'DELETE_WINDOW_EXPIRED');
    // Deleting for oneself has no window.
    expect((await remove(a, chatId, seq, 'me')).status).toBe(204);
    expect((await history(a, chatId)).map((m) => m.seq)).toEqual([]);
    expect((await history(b, chatId)).map((m) => m.seq)).toEqual([seq]);
    await stack().clock.reset();
  });

  it('lets moderators delete at any age, and the peer of a direct chat never', async () => {
    await stack().clock.freeze(new Date('2026-08-02T00:00:00Z'));
    const [owner, admin, member] = await trio();
    const chatId = await createGroup(owner, [admin, member]);
    const role = { role: 'admin' };
    expectStatus(
      await owner.api.put(`/api/chats/${chatId}/members/${admin.user.id}/role`, role),
      204,
    );
    const [fromMember, fromOwner] = [await send(member, chatId), await send(owner, chatId)];
    const direct = await directChat(member, owner);
    const private_ = await send(member, direct, 'private');
    await stack().clock.advance(10 * window);
    expectError(await remove(admin, chatId, fromOwner.seq), 403, 'NOT_ALLOWED');
    expectError(await remove(member, chatId, fromOwner.seq), 403, 'NOT_ALLOWED');
    expectError(await remove(owner, direct, private_.seq), 403, 'NOT_ALLOWED');
    expectStatus(await remove(admin, chatId, fromMember.seq), 204);
    expectStatus(await remove(owner, chatId, fromOwner.seq), 204);
    expectError(await owner.api.get(messagePath(chatId, 1)), 404);
    await stack().clock.reset();
  });
});
