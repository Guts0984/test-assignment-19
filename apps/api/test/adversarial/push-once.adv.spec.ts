import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { addOfflineMembers, type Offline } from '../attacker/bulk';
import { createGroup, people, send, sendRaw } from '../attacker/chats';
import { assertInvariants } from '../attacker/invariants';
import { poll } from '../attacker/poll';
import { assertPushInvariants, settled } from '../attacker/pushes';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';
import type { Stack } from '../attacker/stack';

const stack = useStack({
  workers: 3,
  env: {
    PUSH_GROUP_WINDOW_MS: '600',
    PUSH_TIMEOUT_MS: '700',
    PUSH_BACKOFF_BASE_MS: '100',
    PUSH_MAX_ATTEMPTS: '30',
    JOB_LEASE_MS: '2000',
    FANOUT_BATCH_SIZE: '25',
    PRESENCE_GRACE_MS: '1200',
    PUSH_STUB_CHAOS_DELAY_MS: '1500',
    PUSH_STUB_CHAOS_DELAY_RATE: '0.03',
    PUSH_STUB_CHAOS_INVALID_RATE: '0.02',
  },
});
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const bigGroup = async (stack: Stack, members: number) => {
  const [owner] = (await people(stack, 1)) as [Device];
  const chatId = await createGroup(owner, []);
  return { owner, chatId, offline: await addOfflineMembers(stack, chatId, members) };
};

/**
 * Every device whose token survived must have been told about every message exactly
 * once: the counts of its pushes add up to the number of messages.
 */
const expectExactlyOnce = async (offline: readonly Offline[], chatId: number, messages: number) => {
  const received = (await stack().push.received()).filter((push) => push.chatId === chatId);
  const totals = new Map<string, number>();
  for (const push of received) {
    totals.set(push.token, (totals.get(push.token) ?? 0) + push.count);
  }
  const dead = await stack().db.session.findMany({
    where: { userId: { in: offline.map((o) => o.userId) }, pushToken: null },
    select: { userId: true },
  });
  const invalidated = new Set(dead.map((session) => session.userId));
  const wrong = offline
    .filter((o) => !invalidated.has(o.userId))
    .filter((o) => totals.get(o.token) !== messages)
    .map((o) => [String(o.userId), totals.get(o.token) ?? 0]);
  expect(wrong).toEqual([]);
  for (const total of totals.values()) expect(total).toBeLessThanOrEqual(messages);
  return invalidated.size;
};

describe('INV-8: each push exactly once', () => {
  it('survives the push service`s chaos mode with three workers', async () => {
    await stack().push.chaos(true);
    const { owner, chatId, offline } = await bigGroup(stack(), 120);
    for (let n = 0; n < 4; n += 1) {
      await send(owner, chatId, `chaos ${n}`);
      await pause(250);
    }
    await settled(stack(), 90_000);
    await stack().push.chaos(false);
    const invalidated = await expectExactlyOnce(offline, chatId, 4);
    // Chaos really happened, and dead tokens were removed.
    expect(invalidated).toBeGreaterThan(0);
    const retried = await stack().db.outboxJob.count({
      where: { type: 'pushSend', attempts: { gt: 1 } },
    });
    expect(retried).toBeGreaterThan(0);
    await assertPushInvariants(stack());
  });

  it('gives one push per event when a message is retried and jobs are queued twice', async () => {
    const { owner, chatId, offline } = await bigGroup(stack(), 10);
    const body = { text: 'once', clientMsgId: crypto.randomUUID() };
    await burst(8, () => sendRaw(owner, chatId, body));
    // The dispatcher is made to forget what it queued, again and again.
    for (let n = 0; n < 15; n += 1) {
      await stack().db.outboxJob.updateMany({
        where: { status: 'pending' },
        data: { enqueuedAt: null },
      });
      await pause(100);
    }
    await settled(stack());
    // Even a finished fan-out job run again adds nothing.
    await stack().db.outboxJob.updateMany({
      where: { type: 'messageFanout', status: 'done' },
      data: { status: 'pending', enqueuedAt: null },
    });
    await settled(stack());
    await expectExactlyOnce(offline, chatId, 1);
  });
});

describe('INV-10a: kill -9 of a worker mid fan-out', () => {
  it('still pushes everyone exactly once after the restart', { timeout: 240_000 }, async () => {
    for (const [round, progress] of [1, 200, 400].entries()) {
      const { owner, chatId, offline } = await bigGroup(stack(), 600);
      await stack().push.setLatency(20);
      await send(owner, chatId, `big ${round}`);
      await poll(
        async () =>
          (await stack().db.pushBatch.count({
            where: { chatId, ...(round === 2 ? { status: 'sent' } : {}) },
          })) >= progress,
        'progress',
      );
      await Promise.all(stack().workers.map((worker) => worker.kill()));
      const unfinished = await stack().db.outboxJob.count({ where: { status: 'pending' } });
      expect(unfinished).toBeGreaterThan(0);
      await Promise.all(stack().workers.map((worker) => worker.start()));
      const restarted = performance.now();
      await settled(stack(), 60_000);
      process.stdout.write(
        `RECOVERY ${progress}: ${(performance.now() - restarted).toFixed(0)} ms\n`,
      );
      await stack().push.setLatency(0);
      await expectExactlyOnce(offline, chatId, 1);
    }
    await assertPushInvariants(stack());
    await assertInvariants(stack(), { replay: false });
  });
});

describe('INV-11: Redis loss with pushes pending', () => {
  it('delivers every pending push once after FLUSHALL, also with a worker restart', async () => {
    const { owner, chatId, offline } = await bigGroup(stack(), 300);
    await stack().push.setLatency(15);
    await send(owner, chatId, 'before the flush');
    await poll(async () => (await stack().db.pushBatch.count({ where: { chatId } })) >= 50, 'plan');
    await stack().flushRedis();
    await send(owner, chatId, 'after the flush');
    await stack().flushRedis();
    await stack().workers[0]?.kill();
    await pause(500);
    await stack().flushRedis();
    await stack().workers[0]?.start();
    await settled(stack(), 90_000);
    await stack().push.setLatency(0);
    await expectExactlyOnce(offline, chatId, 2);
    await assertPushInvariants(stack());
  });
});
