import type { Message } from '@messenger/shared/schemas/entities';
import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import {
  createGroup,
  directChat,
  people,
  remove,
  removeMember,
  send,
  sendRaw,
} from '../attacker/chats';
import { codeOf, expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { poll } from '../attacker/poll';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';

const stack = useStack();
const sent = (body: unknown) => (body as { message: Message }).message;
const pair = async () => (await people(stack(), 3)) as [Device, Device, Device];

describe('INV-2: idempotent send', () => {
  it('turns 10 simultaneous copies on both api copies into one message', async () => {
    const [a, b] = await pair();
    for (let round = 0; round < 20; round += 1) {
      const chatId = await createGroup(a, [b]);
      const body = { text: `once ${round}`, clientMsgId: crypto.randomUUID() };
      const replies = await burst(10, (n) =>
        sendRaw({ ...a, api: a.api.on(stack().copies[n % 2]?.url ?? '') }, chatId, body),
      );
      expect(replies.map((r) => r.status)).toEqual(Array(10).fill(200));
      expect(new Set(replies.map((r) => sent(r.body).id)).size).toBe(1);
      expect(new Set(replies.map((r) => sent(r.body).seq))).toEqual(new Set([1]));
      expect(await stack().db.message.count({ where: { chatId } })).toBe(1);
      expect(
        await stack().db.outboxJob.count({
          where: { type: 'messageFanout', payload: { path: ['chatId'], equals: chatId } },
        }),
      ).toBe(1);
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('refuses the same id with another body or in another chat', async () => {
    const [a, b, c] = await pair();
    const [first, second] = [await directChat(a, b), await directChat(a, c)];
    const clientMsgId = crypto.randomUUID();
    await send(a, first, { text: 'original', clientMsgId });
    for (const reply of [
      await sendRaw(a, first, { text: 'changed', clientMsgId }),
      await sendRaw(a, second, { text: 'original', clientMsgId }),
      await sendRaw(a, first, { text: 'original', clientMsgId, replyToSeq: 1 }),
    ]) {
      expectError(reply, 409, 'IDEMPOTENCY_CONFLICT');
    }
    // Upper-case ids are the same id; another sender's id is not.
    const upper = await send(a, first, {
      text: 'original',
      clientMsgId: clientMsgId.toUpperCase(),
    });
    expect(upper.seq).toBe(1);
    expect((await send(b, first, { text: 'mine', clientMsgId })).seq).toBe(2);
    await assertInvariants(stack(), { replay: false });
  });

  it('names the conflict when one id races into two chats', async () => {
    const [a, b] = (await people(stack(), 2)) as [Device, Device];
    for (let round = 0; round < 10; round += 1) {
      const chats = [await createGroup(a, [b]), await createGroup(a, [b])];
      const clientMsgId = crypto.randomUUID();
      const replies = await Promise.all(
        chats.map((chatId) => sendRaw(a, chatId, { clientMsgId, text: 'same' })),
      );
      expect(replies.map((r) => (r.status === 200 ? 'ok' : codeOf(r))).sort()).toEqual([
        'IDEMPOTENCY_CONFLICT',
        'ok',
      ]);
    }
  });

  it('answers a retry with the same seq after deletion, removal and a spent limit', async () => {
    const [a, b] = await pair();
    const chatId = await createGroup(a, [b]);
    const body = { text: 'keep my seq', clientMsgId: crypto.randomUUID() };
    expect((await send(b, chatId, body)).seq).toBe(1);
    for (let n = 0; n < 19; n += 1) await send(b, chatId, `filler ${n}`);
    expectError(await sendRaw(b, chatId, { text: 'over' }), 429, 'RATE_LIMITED');
    // The limit never applies to a repeat.
    for (let n = 0; n < 5; n += 1) expect((await send(b, chatId, body)).seq).toBe(1);
    expect((await remove(a, chatId, 1)).status).toBe(204);
    expect(await send(b, chatId, body)).toMatchObject({ seq: 1, state: 'deleted', text: null });
    expect((await removeMember(a, chatId, b)).status).toBe(204);
    expect((await send(b, chatId, body)).seq).toBe(1);
    await assertInvariants(stack(), { replay: false });
  });

  it('returns the original after a copy dies mid-request, with Redis flushed', async () => {
    const [a, b] = await pair();
    for (let round = 0; round < 5; round += 1) {
      const chatId = await createGroup(a, [b]);
      const body = { text: 'survivor', clientMsgId: crypto.randomUUID() };
      const onSecond = { ...a, api: a.api.on(stack().copies[1]?.url ?? '') };
      const lost = sendRaw(onSecond, chatId, body).catch(() => null);
      if (round % 2 === 1) {
        await poll(
          async () => (await stack().db.message.count({ where: { chatId } })) > 0,
          'commit',
        ).catch(() => undefined);
      }
      await stack().copies[1]?.kill();
      await lost;
      await stack().flushRedis();
      const retried = await send(a, chatId, body);
      await stack().copies[1]?.start();
      expect((await send(onSecond, chatId, body)).id).toBe(retried.id);
      expect(retried.seq).toBe(1);
      expect(await stack().db.message.count({ where: { chatId } })).toBe(1);
    }
    await assertInvariants(stack());
  });
});
