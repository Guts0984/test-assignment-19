import { randomUUID } from 'node:crypto';
import type { Db } from '@messenger/db/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGroup, send } from '../../../apps/api/test/attacker/chats';
import { createHeadless } from '../../../apps/api/test/attacker/device';
import { poll } from '../../../apps/api/test/attacker/poll';
import { connectSocket, type TestSocket } from '../../../apps/api/test/attacker/socket';
import type { Device } from '../../../apps/api/test/attacker/users';
import type { Message } from '@messenger/shared/schemas/entities';
import { expectStatus } from '../../../apps/api/test/attacker/users';
import { flushRedis, killService, startService } from '../src/support/compose';
import { assertState, openDb } from '../src/support/database';
import { base, crowd } from '../src/support/people';
import { offlineMembers, shownFor } from '../src/support/pushes';
import { insist } from '../src/support/retry';

let db: Db;
const sockets: TestSocket[] = [];
beforeAll(() => {
  db = openDb();
});
afterAll(async () => {
  for (const socket of sockets) socket.close();
  startService('redis');
  await db.$disconnect();
});

const connect = async (device: Device): Promise<TestSocket> => {
  const socket = await connectSocket({ url: base, token: device.token });
  sockets.push(socket);
  await socket.waitFor(() => socket.of('sync').length > 0, 'rooms');
  return socket;
};

describe('ST:flushall (AC-12, INV-11)', () => {
  it('loses no message, resyncs every device, recovers presence and pushes once', async () => {
    const people = await crowd(8, 700);
    const [owner, ...others] = people as [Device, ...Device[]];
    const chatId = await createGroup(owner, others, { title: 'flush' });
    const offline = await offlineMembers(db, chatId, 200);
    const devices = await Promise.all(
      people.map(async (device) => {
        const headless = createHeadless(device);
        await headless.bootstrap();
        return headless;
      }),
    );
    const live = await Promise.all(people.map(connect));

    const writing = Promise.all(
      people.map(async (writer) => {
        const ids: string[] = [];
        for (let i = 0; i < 15; i += 1) {
          const clientMsgId = randomUUID();
          const reply = await insist(() =>
            writer.api.post(`/api/chats/${chatId}/messages`, { clientMsgId, text: `m${i}` }),
          );
          ids.push(expectStatus<{ message: Message }>(reply, 200).message.clientMsgId);
        }
        return ids;
      }),
    );
    await poll(async () => (await db.message.count({ where: { chatId } })) > 20, 'traffic');
    flushRedis();
    await poll(async () => (await db.message.count({ where: { chatId } })) > 60, 'more traffic');
    flushRedis();
    killService('redis');
    startService('redis');
    const accepted = (await writing).flat();

    const rows = await db.message.findMany({ where: { chatId }, orderBy: { seq: 'asc' } });
    expect(rows.map((row) => row.clientMsgId).sort()).toEqual([...accepted].sort());
    expect(rows.map((row) => Number(row.seq))).toEqual(accepted.map((_, i) => i + 1));
    // Every connection is told to sync, and syncing makes every device complete.
    for (const [index, device] of devices.entries()) {
      await live[index]?.waitFor(() => (live[index]?.of('sync').length ?? 0) > 1, 'a sync hint');
      await insist(async () => {
        await device.sync();
        return owner.api.get('/api/health');
      });
      const seen = device.snapshot().find((chat) => chat.chatId === chatId);
      expect(seen?.messages.map((m) => m.seq)).toEqual(rows.map((row) => Number(row.seq)));
    }
    // Presence rebuilds from the live connections, and delivery works again.
    const watcher = live[0] as TestSocket;
    const peer = others[0] as Device;
    await poll(async () => {
      const reply = await watcher.emit('presence.watch', { userIds: [peer.user.id] });
      return JSON.stringify(reply).includes('"online":true');
    }, 'presence');
    await send(owner, chatId, 'after the flush');
    await watcher.waitFor(
      () => watcher.messages().some((m) => m.text === 'after the flush'),
      'live delivery',
    );
    await poll(
      async () =>
        (await db.pushBatch.count({ where: { chatId, status: { in: ['open', 'sending'] } } })) ===
        0,
      'pushes',
      300_000,
    );
    const shown = await shownFor(chatId);
    const total = rows.length + 1;
    // Each offline device was told of every message exactly once, in grouped pushes.
    const wrong = offline.filter(({ token }) => {
      const told = (shown.get(token) ?? []).reduce((sum, push) => sum + push.count, 0);
      return told !== total;
    });
    expect(wrong).toEqual([]);
    await assertState(db);
  }, 600_000);
});
