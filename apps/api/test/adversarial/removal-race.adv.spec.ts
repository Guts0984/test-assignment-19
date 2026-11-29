import { describe, expect, it } from 'vitest';
import {
  createGroup,
  history,
  people,
  PNG,
  read,
  removeMember,
  send,
  sendRaw,
  uploadId,
} from '../attacker/chats';
import { createHeadless } from '../attacker/device';
import { expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, signIn, type Device } from '../attacker/users';
import type { Message } from '@messenger/shared/schemas/entities';

const stack = useStack();

describe('INV-6: a removed member receives nothing more', () => {
  it('cuts every channel the moment the removal is answered', async () => {
    const [owner, writer, member] = (await people(stack(), 3)) as [Device, Device, Device];
    for (let round = 0; round < 20; round += 1) {
      const chatId = await createGroup(owner, [writer, member], { historyVisible: true });
      const fileId = await uploadId(writer, PNG);
      const early = await send(writer, chatId, { text: 'before removal', attachmentIds: [fileId] });
      const link = expectStatus<{ url: string }>(
        await member.api.post(`/api/files/${fileId}/link`, {}),
        200,
      );
      const phone = await signIn(stack(), member.user, { copy: round });
      const watcher = createHeadless(phone);
      await watcher.bootstrap();

      const [removed, ...sends] = await Promise.all([
        removeMember(owner, chatId, member),
        sendRaw(writer, chatId, { text: `raceword${round} one` }),
        sendRaw(writer, chatId, { text: `raceword${round} two` }),
        sendRaw(member, chatId, { text: 'last words' }),
      ]);
      expect(removed.status).toBe(204);
      const after = await send(writer, chatId, `afterword${round}`);
      const row = await stack().db.membership.findUniqueOrThrow({
        where: { chatId_userId: { chatId, userId: member.user.id } },
      });
      const removalSeq = Number(row.removedSeq);
      // Whatever was stored for the removed member's own attempt precedes the removal.
      const own = sends[2];
      if (own.status === 200) {
        expect((own.body as { message: Message }).message.seq).toBeLessThanOrEqual(removalSeq);
      } else {
        expectError(own, 404, 'CHAT_NOT_FOUND');
      }
      expect(after.seq).toBeGreaterThan(removalSeq);

      for (const device of [member, phone]) {
        expectError(await device.api.get(`/api/chats/${chatId}`), 404, 'CHAT_NOT_FOUND');
        expectError(await device.api.get(`/api/chats/${chatId}/messages`), 404);
        expectError(await device.api.get(`/api/chats/${chatId}/messages?around=${after.seq}`), 404);
        expectError(
          await device.api.get(`/api/chats/${chatId}/messages/${early.seq}/readers`),
          404,
        );
        expectError(await device.api.get(`/api/chats/${chatId}/members`), 404);
        expectError(await device.api.get(`/api/search?q=afterword${round}&chatId=${chatId}`), 404);
        const hits = await device.api.get(`/api/search?q=afterword${round}`);
        expect(hits.body).toMatchObject({ hits: [] });
        expectError(await device.api.post(`/api/files/${fileId}/link`, {}), 404);
        expectError(await sendRaw(device, chatId, { text: 'still here?' }), 404);
        expectError(await read(device, chatId, after.seq), 404);
        expect((await device.api.get('/api/chats')).text).not.toContain(`afterword${round}`);
      }
      // The link issued while a member no longer opens.
      expectError(await member.api.get(link.url), 404);
      await watcher.sync();
      expect(watcher.snapshot().map((c) => c.chatId)).not.toContain(chatId);
      expect(JSON.stringify(watcher.state().chats[chatId]?.messages ?? {})).not.toContain(
        'afterword',
      );
      const feed = await phone.api.get('/api/sync?cursor=0');
      expect(feed.text).not.toContain(`afterword${round}`);
      expect((await history(writer, chatId)).at(-1)?.text).toBe(`afterword${round}`);
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('holds across an api restart and Redis loss, and a re-added member sees only new history', async () => {
    const [owner, member] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(owner, [member]);
    await send(owner, chatId, 'first period');
    expectStatus(await removeMember(owner, chatId, member), 204);
    expectStatus(await removeMember(owner, chatId, member), 204);
    await send(owner, chatId, 'while away');
    await stack().flushRedis();
    await stack().copies[1]?.kill();
    await stack().copies[1]?.start();
    for (const copy of stack().copies) {
      expectError(await member.api.on(copy.url).get(`/api/chats/${chatId}/messages`), 404);
    }
    expectStatus(
      await owner.api.post(`/api/chats/${chatId}/members`, { userIds: [member.user.id] }),
      204,
    );
    await send(owner, chatId, 'second period');
    expect((await history(member, chatId)).map((m) => m.text)).toEqual(['second period']);
    await assertInvariants(stack());
  });
});
