import type { PushBatch } from '@messenger/db/client';
import type { Deps } from '../../infra/deps';
import { onlineSessions, presenceRebuilding } from '../presence';
import { done, later, type Handler, type Outcome } from '../runner/handler';
import {
  closeBatch,
  hasEarlierPending,
  lastSentAt,
  setBatchStatus,
  stillEligible,
} from './batch.repo';
import { composePush, dedupKey } from './domain/compose';

const ORDER_WAIT_MS = 250;

/** Why the batch cannot be sent yet, as the time to look again. */
const waitUntil = async (deps: Deps, batch: PushBatch, now: Date): Promise<Date | null> => {
  const window = deps.env.PUSH_GROUP_WINDOW_MS;
  if (batch.status === 'open' && now < batch.deliverAfter) return batch.deliverAfter;
  if (await presenceRebuilding(deps)) return new Date(now.getTime() + deps.env.PRESENCE_GRACE_MS);
  if (await hasEarlierPending(deps.db, batch)) return new Date(now.getTime() + ORDER_WAIT_MS);
  // Never two pushes for one device and chat within a window, however late the worker.
  const previous = await lastSentAt(deps.db, batch);
  const free = previous ? new Date(previous.getTime() + window) : null;
  return free && free > now ? free : null;
};

const deliver = async (deps: Deps, batch: PushBatch, now: Date): Promise<Outcome> => {
  const { db } = deps;
  await closeBatch(db, batch);
  const items = await stillEligible(db, batch, now);
  const online = await onlineSessions(deps, [batch.sessionId]);
  if (items.length === 0 || online.has(batch.sessionId)) {
    await setBatchStatus(db, batch.id, 'dropped');
    return done;
  }
  const session = await db.session.findUniqueOrThrow({ where: { id: batch.sessionId } });
  const token = session.pushToken ?? '';
  const chat = await db.chat.findUniqueOrThrow({ where: { id: batch.chatId } });
  const result = await deps.push.send({
    token,
    // The push service shows each key once, so a retry after a lost answer is safe.
    idempotencyKey: dedupKey(batch.sessionId, batch.chatId, batch.windowStart),
    chatId: Number(batch.chatId),
    text: composePush(items, chat.title),
    count: items.length,
  });
  if (result === 'invalidToken') {
    await db.session.updateMany({ where: { pushToken: token }, data: { pushToken: null } });
    await setBatchStatus(db, batch.id, 'dropped');
    return done;
  }
  await setBatchStatus(db, batch.id, 'sent', await deps.clock.now());
  return done;
};

export const push: Handler<'pushSend'> = {
  run: async (deps, { batchId }) => {
    const batch = await deps.db.pushBatch.findUnique({ where: { id: batchId } });
    if (!batch || batch.status === 'sent' || batch.status === 'dropped') return done;
    const now = await deps.clock.now();
    const wait = await waitUntil(deps, batch, now);
    return wait ? later(wait) : deliver(deps, batch, now);
  },
  exhausted: ({ db }, { batchId }) => setBatchStatus(db, BigInt(batchId), 'failed'),
};
