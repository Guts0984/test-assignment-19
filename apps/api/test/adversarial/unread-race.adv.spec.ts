import type { ChatList } from '@messenger/shared/schemas/api/chats';
import { describe, expect, it } from 'vitest';
import { createGroup, people, read, remove, send, sendRaw } from '../attacker/chats';
import { createHeadless } from '../attacker/device';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, signIn, type Device } from '../attacker/users';

const stack = useStack();
const chatList = async (device: Device) =>
  expectStatus<ChatList>(await device.api.get('/api/chats?limit=100'), 200);

describe('INV-3: unread counts are exact', () => {
  it('survives sends, reads on two devices, deletes and blocks all at once', async () => {
    const [reader, writer, noisy] = (await people(stack(), 3)) as [Device, Device, Device];
    const phone = await signIn(stack(), reader.user, { copy: 1 });
    const groups = [
      await createGroup(writer, [reader, noisy]),
      await createGroup(noisy, [reader, writer]),
    ];
    const watcher = createHeadless(phone);
    await watcher.bootstrap();
    for (let round = 0; round < 20; round += 1) {
      const chatId = groups[round % 2] as number;
      await stack().clock.advance(11_000);
      const early = await send(writer, chatId, `early ${round}`);
      const results = await Promise.all([
        sendRaw(writer, chatId, { text: 'a' }),
        sendRaw(noisy, chatId, { text: 'b' }),
        sendRaw(writer, chatId, { text: 'c' }),
        read(reader, chatId, early.seq),
        read(phone, chatId, early.seq + 2),
        remove(writer, chatId, early.seq),
        round % 2 === 0
          ? reader.api.put(`/api/blocks/${noisy.user.id}`)
          : reader.api.del(`/api/blocks/${noisy.user.id}`),
        remove(reader, chatId, early.seq, 'me'),
        read(phone, chatId, 1),
      ]);
      expect(results.map((r) => r.status).filter((s) => s >= 400 && s !== 404)).toEqual([]);
      const list = await chatList(reader);
      const sum = list.chats.reduce((total, chat) => total + chat.unread, 0);
      expect(list.totalUnread).toBe(sum);
      await watcher.sync();
      for (const chat of list.chats) {
        const seen = watcher.snapshot().find((c) => c.chatId === chat.chat.id);
        expect([seen?.unread, seen?.readUpTo]).toEqual([chat.unread, chat.readUpTo]);
      }
      expect(watcher.totalUnread()).toBe(list.totalUnread);
      await assertInvariants(stack(), { replay: false });
    }
    await assertInvariants(stack());
  });

  it('never moves a marker backwards or past the end, whatever the order', async () => {
    const [a, b] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(a, [b]);
    for (let n = 0; n < 10; n += 1) await send(a, chatId, `${n}`);
    await Promise.all([8, 3, 1_000_000, 9, 2].map((seq) => read(b, chatId, seq)));
    const marker = async () =>
      (await chatList(b)).chats.find((c) => c.chat.id === chatId)?.readUpTo;
    expect(await marker()).toBe(10);
    await read(b, chatId, 4);
    await stack().flushRedis();
    expect(await marker()).toBe(10);
    // Another user's marker is untouched, and a stranger cannot set one.
    const row = await stack().db.membership.findUniqueOrThrow({
      where: { chatId_userId: { chatId, userId: a.user.id } },
    });
    expect(Number(row.readUpTo)).toBe(0);
    const [stranger] = (await people(stack(), 1)) as [Device];
    expect((await read(stranger, chatId, 1)).status).toBe(404);
  });

  it('keeps counting exactly across an api restart', async () => {
    const [a, b] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(a, [b]);
    const traffic = Promise.allSettled(
      Array.from({ length: 15 }, (_, n) => [
        sendRaw(a, chatId, { text: `${n}` }),
        read(b, chatId, n),
      ]).flat(),
    );
    await stack().copies[0]?.kill();
    await stack().flushRedis();
    await traffic;
    await stack().copies[0]?.start();
    await assertInvariants(stack());
  });
});
