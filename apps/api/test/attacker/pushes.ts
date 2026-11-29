import { expect } from 'vitest';
import { poll } from './poll';
import type { Stack } from './stack';
import { expectStatus, type Device } from './users';

/** Gives a signed-in device a push token, as the web client does. */
export const withPush = async (stack: Stack, device: Device): Promise<string> => {
  const token = stack.push.token();
  expectStatus(await device.api.put('/api/devices/current/push-token', { token }), 204);
  return token;
};

/** Waits until no background work is left to do now or in a push window. */
export const settled = async (stack: Stack, timeoutMs = 60_000): Promise<void> => {
  await poll(
    async () => (await stack.db.outboxJob.count({ where: { status: 'pending' } })) === 0,
    'all jobs to finish',
    timeoutMs,
  );
};

/** The push invariants: one push per window and per message, and no job lost. */
export const assertPushInvariants = async (stack: Stack): Promise<void> => {
  const received = await stack.push.received();
  const sent = await stack.db.pushBatch.count({ where: { status: 'sent' } });
  expect(received.length, 'every shown push is a sent batch').toBeGreaterThanOrEqual(sent);
  const unfinished = await stack.db.$queryRaw<unknown[]>`
    SELECT b.id FROM push_batches b WHERE b.status IN ('open', 'sending') AND NOT EXISTS (
      SELECT 1 FROM outbox o WHERE o.type = 'pushSend' AND o.status <> 'done'
        AND (o.payload->>'batchId')::bigint = b.id)`;
  expect(unfinished, 'no push is lost').toEqual([]);
  const close = await stack.db.$queryRaw<unknown[]>`
    SELECT a.id FROM push_batches a JOIN push_batches b
      ON b.session_id = a.session_id AND b.chat_id = a.chat_id AND b.id <> a.id
    WHERE a.status = 'sent' AND b.status = 'sent' AND b.sent_at >= a.sent_at
      AND b.sent_at - a.sent_at < interval '1 millisecond' * ${Number(stack.env['PUSH_GROUP_WINDOW_MS'])}`;
  expect(close, 'at most one push per device and chat within a window').toEqual([]);
};
