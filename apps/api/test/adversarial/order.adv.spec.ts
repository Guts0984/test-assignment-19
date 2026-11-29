import type { Message } from '@messenger/shared/schemas/entities';
import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { createGroup, history, people, remove, removeMember, sendRaw } from '../attacker/chats';
import { createHeadless } from '../attacker/device';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';

const stack = useStack();
const seqOf = (body: unknown) => (body as { message: Message }).message.seq;

describe('INV-1: one gap-free order for everyone', () => {
  it('numbers 50 simultaneous senders on both copies without gaps or duplicates', async () => {
    const members = await people(stack(), 50);
    const [owner, ...rest] = members as [Device, ...Device[]];
    for (let round = 0; round < 20; round += 1) {
      const chatId = await createGroup(owner, rest);
      const watchers = [members[1], members[2]].map((m) => createHeadless(m as Device));
      await Promise.all(watchers.map((w) => w.bootstrap()));
      const replies = await burst(50, (n) =>
        sendRaw(members[n] as Device, chatId, { text: `r${round} m${n}` }),
      );
      expect(replies.map((r) => r.status)).toEqual(Array(50).fill(200));
      const seqs = replies.map((r) => seqOf(r.body)).sort((a, b) => a - b);
      expect(seqs).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
      await Promise.all(watchers.map((w) => w.sync()));
      const page = await history(members[3] as Device, chatId, '?limit=100');
      const order = page.map((m) => [m.seq, m.text]);
      for (const watcher of watchers) {
        const chat = watcher.snapshot().find((c) => c.chatId === chatId);
        expect(chat?.messages.map((m) => [m.seq, m.text])).toEqual(order);
      }
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('burns no seq on rejected, duplicated or interrupted sends', async () => {
    const [owner, kept, removed, outsider] = (await people(stack(), 4)) as [
      Device,
      Device,
      Device,
      Device,
    ];
    for (let round = 0; round < 20; round += 1) {
      const chatId = await createGroup(owner, [kept, removed]);
      const clientMsgId = crypto.randomUUID();
      const [, ...replies] = await Promise.all([
        removeMember(owner, chatId, removed),
        sendRaw(kept, chatId, { text: 'twice', clientMsgId }),
        sendRaw(kept, chatId, { text: 'twice', clientMsgId }),
        sendRaw(kept, chatId, { text: 'different body', clientMsgId }),
        sendRaw(removed, chatId, { text: 'am I out?' }),
        sendRaw(outsider, chatId, { text: 'let me in' }),
        sendRaw(kept, chatId, { text: '   ' }),
        sendRaw(kept, chatId, { text: 'reply to nothing', replyToSeq: 999 }),
        sendRaw(kept, chatId, { text: 'stolen file', attachmentIds: [999_999] }),
        sendRaw(owner, chatId, { text: 'fine' }),
        sendRaw(owner, chatId, { text: 'also fine' }),
      ]);
      expect(replies.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
      const chat = await stack().db.chat.findUniqueOrThrow({ where: { id: chatId } });
      const stored = await stack().db.message.count({ where: { chatId } });
      expect(Number(chat.lastSeq)).toBe(stored);
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('keeps the order when a copy is killed mid-burst and clients retry', async () => {
    const members = await people(stack(), 20);
    const [owner, ...rest] = members as [Device, ...Device[]];
    const chatId = await createGroup(owner, rest);
    const outgoing = members.map((member, n) => ({
      member,
      body: { text: `n${n}`, clientMsgId: crypto.randomUUID() },
    }));
    const first = Promise.allSettled(
      outgoing.map(({ member, body }) => sendRaw(member, chatId, body)),
    );
    await stack().copies[1]?.kill();
    await stack().flushRedis();
    await first;
    await stack().copies[1]?.start();
    // Whatever happened to the first attempt, every client sends again.
    for (const { member, body } of outgoing) {
      const reply = await sendRaw(member, chatId, body);
      expect(reply.status, reply.text).toBe(200);
    }
    const messages = await history(owner, chatId, '?limit=100');
    expect(messages.map((m) => m.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    await remove(owner, chatId, 1);
    await assertInvariants(stack());
  });
});
