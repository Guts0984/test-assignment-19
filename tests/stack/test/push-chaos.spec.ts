import type { Db } from '@messenger/db/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGroup, send } from '../../../apps/api/test/attacker/chats';
import { poll } from '../../../apps/api/test/attacker/poll';
import { openDb } from '../src/support/database';
import { signIn } from '../src/support/people';
import { offlineMembers, shownFor, stubCommand } from '../src/support/pushes';

const MEMBERS = 100;
const ROUNDS = 3;
let db: Db;
beforeAll(async () => {
  db = openDb();
  await stubCommand({ command: 'chaos', enabled: true });
});
afterAll(async () => {
  await stubCommand({ command: 'chaos', enabled: false });
  await db.$disconnect();
});

describe('ST:push-chaos (AC-11)', () => {
  it('shows each push once through errors, silence and delay, and drops dead tokens', async () => {
    const alice = await signIn('alice');
    const chatId = await createGroup(alice, [], { title: 'chaos' });
    const members = await offlineMembers(db, chatId, MEMBERS);
    // A token the service forgets between rounds, besides those chaos picks itself.
    const doomed = members[0]?.token ?? '';
    const unfinished = () =>
      db.pushBatch.count({ where: { chatId, status: { in: ['open', 'sending'] } } });
    const planning = () =>
      db.outboxJob.count({
        where: {
          type: 'messageFanout',
          status: 'pending',
          payload: { path: ['chatId'], equals: chatId },
        },
      });
    for (let round = 1; round <= ROUNDS; round += 1) {
      if (round === 2) await stubCommand({ command: 'invalidate', token: doomed });
      await send(alice, chatId, `round ${round}`);
      await poll(async () => (await planning()) === 0, 'the fan-out', 60_000);
      await poll(async () => (await unfinished()) === 0, `round ${round}`, 300_000);
    }

    const shown = await shownFor(chatId);
    const alive = await db.session.findMany({
      where: { pushToken: { in: members.map((member) => member.token) } },
      select: { pushToken: true },
    });
    const kept = new Set(alive.map((session) => session.pushToken));
    expect(kept.has(doomed)).toBe(false);
    expect(kept.size).toBeGreaterThan(0);
    const wrong = members.filter(({ token }) => {
      const counts = shown.get(token)?.map((push) => push.count) ?? [];
      // A live token saw every round once; a dead one nothing twice, then nothing.
      const onceEach = counts.every((count) => count === 1);
      return !onceEach || (kept.has(token) ? counts.length !== ROUNDS : counts.length >= ROUNDS);
    });
    expect(wrong).toEqual([]);
    expect(await db.pushBatch.count({ where: { chatId, status: 'failed' } })).toBe(0);
  }, 900_000);
});
