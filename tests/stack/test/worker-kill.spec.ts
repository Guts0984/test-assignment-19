import type { Db } from '@messenger/db/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGroup, send } from '../../../apps/api/test/attacker/chats';
import { poll } from '../../../apps/api/test/attacker/poll';
import { flushRedis, killService, startService } from '../src/support/compose';
import { assertState, openDb } from '../src/support/database';
import { signIn } from '../src/support/people';
import { offlineMembers, shownFor } from '../src/support/pushes';

const MEMBERS = 1500;
let db: Db;
beforeAll(() => {
  db = openDb();
});
afterAll(async () => {
  startService('worker');
  await db.$disconnect();
});

describe('ST:worker-kill (AC-11, INV-10a)', () => {
  it('gives every device exactly one push although the worker dies mid fan-out', async () => {
    const alice = await signIn('alice');
    const chatId = await createGroup(alice, [], { title: 'kill' });
    const members = await offlineMembers(db, chatId, MEMBERS);
    await send(alice, chatId, 'for everyone');

    const reached = async () => (await shownFor(chatId)).size;
    // Killed at several points of the delivery; the last time Redis is lost too.
    for (const [round, point] of [1, MEMBERS / 4, MEMBERS / 2].entries()) {
      await poll(async () => (await reached()) >= point, `${point} pushes`, 120_000);
      killService('worker');
      if (round === 2) flushRedis();
      startService('worker');
    }
    await poll(async () => (await reached()) === MEMBERS, 'every device', 300_000);
    // Nothing is left that could still send, so the counts are final.
    await poll(
      async () =>
        (await db.pushBatch.count({ where: { chatId, status: { in: ['open', 'sending'] } } })) ===
        0,
      'all windows to close',
      120_000,
    );
    const shown = await shownFor(chatId);
    expect(members.filter((member) => shown.get(member.token)?.length !== 1)).toEqual([]);
    await assertState(db);
  }, 600_000);
});
