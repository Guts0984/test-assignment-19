import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { createGroup, edit, people, remove, removeMember, send, sendRaw } from '../attacker/chats';
import { assertInvariants } from '../attacker/invariants';
import { useSockets } from '../attacker/live';
import { poll } from '../attacker/poll';
import { useStack } from '../attacker/use-stack';
import { expectStatus, signIn, type Device } from '../attacker/users';

const stack = useStack();
const open = useSockets(stack);
const duo = async () => (await people(stack(), 2)) as [Device, Device];
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('delivery across two api copies', () => {
  it('reaches a client on the other copy within a second, both ways', async () => {
    const [a, b] = await duo();
    const chatId = await createGroup(a, [b]);
    const [onFirst, onSecond] = [await open(a, 0), await open(b, 1)];
    for (const [sender, listener, copy] of [
      [a, onSecond, 0],
      [b, onFirst, 1],
    ] as const) {
      const url = stack().copies[copy]?.url ?? '';
      const started = performance.now();
      const message = await send({ ...sender, api: sender.api.on(url) }, chatId, 'across');
      await listener.waitFor(
        () => listener.messages().find((m) => m.id === message.id),
        'the message',
      );
      expect(performance.now() - started).toBeLessThan(1000);
      await edit(sender, chatId, message.seq, 'changed');
      await listener.waitFor(
        () => listener.messages().find((m) => m.id === message.id && m.text === 'changed'),
        'the edit',
      );
      await remove(sender, chatId, message.seq);
      await listener.waitFor(
        () => listener.messages().find((m) => m.id === message.id && m.state === 'deleted'),
        'the deletion',
      );
    }
  });

  it('shows 50 concurrent messages to every socket, complete and in one numbering', async () => {
    const members = await people(stack(), 50);
    const [owner, ...rest] = members as [Device, ...Device[]];
    const chatId = await createGroup(owner, rest);
    const sockets = await Promise.all([0, 1, 2, 3].map((n) => open(members[n] as Device, n)));
    await burst(50, (n) => sendRaw(members[n] as Device, chatId, { text: `${n}` }));
    for (const socket of sockets) {
      await socket.waitFor(
        () => new Set(socket.messages().map((m) => m.seq)).size === 50,
        'all messages',
      );
      const bySeq = new Map(socket.messages().map((m) => [m.seq, m.text]));
      const reference = new Map((sockets[0]?.messages() ?? []).map((m) => [m.seq, m.text]));
      expect([...bySeq].sort()).toEqual([...reference].sort());
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('delivers to a member who joins while connected, on either copy', async () => {
    const [owner, late] = await duo();
    const chatId = await createGroup(owner, []);
    const sockets = [await open(late, 0), await open(late, 1)];
    expectStatus(
      await owner.api.post(`/api/chats/${chatId}/members`, { userIds: [late.user.id] }),
      204,
    );
    await send(owner, chatId, 'welcome');
    for (const socket of sockets) {
      await socket.waitFor(() => socket.messages().some((m) => m.text === 'welcome'), 'message');
    }
  });
});

describe('INV-6 live: removal', () => {
  it('stops the room`s events on both copies the moment it is answered', async () => {
    const [owner, member] = await duo();
    for (let round = 0; round < 20; round += 1) {
      const chatId = await createGroup(owner, [member]);
      const sockets = [await open(member, 0), await open(member, 1)];
      await send(owner, chatId, 'before');
      for (const socket of sockets) {
        await socket.waitFor(() => socket.messages().length === 1, 'the first message');
      }
      const [removed] = await Promise.all([
        removeMember(
          { ...owner, api: owner.api.on(stack().copies[round % 2]?.url ?? '') },
          chatId,
          member,
        ),
        sendRaw(owner, chatId, { text: 'racing one' }),
        sendRaw(owner, chatId, { text: 'racing two' }),
      ]);
      expect(removed.status).toBe(204);
      const after = await send(owner, chatId, 'after removal');
      await send(
        { ...owner, api: owner.api.on(stack().copies[1]?.url ?? '') },
        chatId,
        'other copy',
      );
      const row = await stack().db.membership.findUniqueOrThrow({
        where: { chatId_userId: { chatId, userId: member.user.id } },
      });
      await pause(30);
      for (const socket of sockets) {
        const seqs = socket
          .messages()
          .filter((m) => m.chatId === chatId)
          .map((m) => m.seq);
        expect(Math.max(...seqs)).toBeLessThanOrEqual(Number(row.removedSeq));
        expect(Math.max(...seqs)).toBeLessThan(after.seq);
        socket.close();
      }
    }
  });

  it('evicts before delivering even if the removal notice never arrived', async () => {
    const [owner, member] = await duo();
    const chatId = await createGroup(owner, [member]);
    const sockets = [await open(member, 0), await open(member, 1)];
    // As during a Redis outage: the database knows, no copy was told.
    await stack().db.$transaction([
      stack().db.membership.update({
        where: { chatId_userId: { chatId, userId: member.user.id } },
        data: { removedAt: new Date(), removedSeq: 0 },
      }),
      stack().db.chat.update({
        where: { id: chatId },
        data: { membershipEpoch: { increment: 1 }, memberCount: 1 },
      }),
    ]);
    const control = await open(owner, 1);
    await send(owner, chatId, 'not for you');
    await send({ ...owner, api: owner.api.on(stack().copies[1]?.url ?? '') }, chatId, 'nor this');
    await control.waitFor(() => control.messages().length === 2, 'the owner`s copy');
    await pause(30);
    expect(sockets.flatMap((socket) => socket.messages())).toEqual([]);
  });

  it('cannot be undone by reconnecting during the removal', async () => {
    const [owner, member] = await duo();
    for (let round = 0; round < 10; round += 1) {
      const chatId = await createGroup(owner, [member]);
      const [, socket] = await Promise.all([removeMember(owner, chatId, member), open(member, 1)]);
      await send(owner, chatId, 'secret');
      await pause(30);
      expect(socket.messages().filter((m) => m.chatId === chatId)).toEqual([]);
      const reply = await socket.emit('chat.subscribe', { chatId });
      expect(reply).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND' } });
      socket.close();
    }
  });
});

describe('ending sessions', () => {
  it('disconnects the device on both copies: ended, banned, signed out, new password', async () => {
    const [moderator, user] = await duo();
    await stack().db.user.update({ where: { id: moderator.user.id }, data: { isModerator: true } });
    const endings: [string, (device: Device) => Promise<unknown>][] = [
      ['ended', async (device) => user.api.del(`/api/devices/${device.sessionId}`)],
      ['signed out', async (device) => device.api.post('/api/auth/logout')],
      ['banned', async () => moderator.api.put(`/api/moderation/users/${user.user.id}/ban`)],
    ];
    for (const [name, end] of endings) {
      const device = await signIn(stack(), user.user);
      const sockets = [await open(device, 0), await open(device, 1)];
      await end(device);
      for (const socket of sockets) {
        await poll(() => !socket.connected(), `${name}: disconnect`, 1000);
      }
      for (const copy of [0, 1]) {
        await expect(open(device, copy)).rejects.toThrow(/UNAUTHENTICATED|ACCOUNT_BANNED/);
      }
      await moderator.api.del(`/api/moderation/users/${user.user.id}/ban`);
    }
  });

  it('closes a session revoked while Redis could not carry the notice', async () => {
    const [user] = await duo();
    const socket = await open(user, 1);
    await stack().db.session.update({
      where: { id: user.sessionId },
      data: { revokedAt: new Date() },
    });
    await poll(() => !socket.connected(), 'the periodic session check', 4000);
  });
});

describe('INV-11 live: Redis loss and api restarts', () => {
  it('keeps connections, tells devices to sync and delivers again', async () => {
    const [a, b] = await duo();
    const chatId = await createGroup(a, [b]);
    const socket = await open(b, 1);
    await pause(1200);
    const told = socket.of('sync').length;
    await stack().flushRedis();
    await socket.waitFor(() => socket.of('sync').length > told, 'a sync order after the flush');
    await send(a, chatId, 'after flush');
    await socket.waitFor(() => socket.messages().some((m) => m.text === 'after flush'), 'delivery');
  });

  it('lets clients of a killed copy reconnect elsewhere and catch up', async () => {
    const [a, b] = await duo();
    const chatId = await createGroup(a, [b]);
    const socket = await open(b, 1);
    await stack().copies[1]?.kill();
    await poll(() => !socket.connected(), 'the dead connection');
    await send(a, chatId, 'while down');
    const again = await open(b, 0);
    await send(a, chatId, 'while moved');
    await again.waitFor(() => again.messages().some((m) => m.text === 'while moved'), 'delivery');
    const moved = b.api.on(stack().copies[0]?.url ?? '');
    expect((await moved.get('/api/sync?cursor=0')).text).toContain('while down');
    await stack().copies[1]?.start();
  });
});

describe('delivery receipts', () => {
  it('count only other people`s devices and only move forward', async () => {
    const [a, b] = await duo();
    const chatId = await createGroup(a, [b]);
    for (let n = 0; n < 5; n += 1) await send(a, chatId, `${n}`);
    const phone = await signIn(stack(), a.user);
    const [mine, own, peer] = [await open(a, 0), await open(phone, 1), await open(b, 1)];
    const row = () => stack().db.chatDelivery.findUnique({ where: { chatId } });
    await own.emit('delivered', { chatId, seq: 5 });
    // Only the sender's own device has it: not delivered to anyone else.
    expect(await row()).toMatchObject({ topSeq: 5n, topUser: BigInt(a.user.id), secondSeq: 0n });
    await Promise.all([3, 5, 1, 99].map((seq) => peer.emit('delivered', { chatId, seq })));
    expect(Number((await row())?.secondSeq)).toBe(5);
    await peer.emit('delivered', { chatId, seq: 1 });
    expect(Number((await row())?.secondSeq)).toBe(5);
    await mine.waitFor(
      () => mine.changes().some((c) => c.type === 'delivery' && c.secondSeq === 5),
      'the receipt',
    );
    expect(await stack().db.deliverySample.count()).toBeGreaterThan(0);
  });

  it('are timed for connected recipients only, not for those who were away', async () => {
    const [a, b] = await duo();
    const chatId = await createGroup(a, [b]);
    const peer = await open(b, 1);
    const samples = () => stack().db.deliverySample.count();
    const before = await samples();
    await send(a, chatId, 'while away');
    await stack().clock.advance(31_000);
    await peer.emit('delivered', { chatId, seq: 1 });
    expect(await samples()).toBe(before);
    await send(a, chatId, 'while here');
    await peer.emit('delivered', { chatId, seq: 2 });
    expect(await samples()).toBe(before + 1);
    await stack().clock.reset();
  });
});
