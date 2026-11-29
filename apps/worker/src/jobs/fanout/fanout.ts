import { deliveredKey } from '@messenger/shared/realtime/messages';
import { onlineSessions, presenceRebuilding } from '../presence';
import { done, later, type Handler } from '../runner/handler';
import { addToWindows, eligibleDevices } from './plan.repo';

/**
 * For one new message: tells devices to sync if no api copy delivered it, then plans
 * pushes for offline devices a page at a time, checkpointed so that a restart
 * continues where it stopped.
 */
export const fanout: Handler<'messageFanout'> = {
  run: async (deps, payload, { progress }) => {
    const { db, env, redis, clock } = deps;
    const { chatId, seq } = payload;
    const message = await db.message.findUnique({ where: { chatId_seq: { chatId, seq } } });
    if (!message || message.state === 'deleted') return done;
    if (payload.afterSession === undefined && !(await redis.exists(deliveredKey(chatId, seq)))) {
      const chat = await db.chat.findUniqueOrThrow({ where: { id: chatId } });
      deps.announce({ type: 'hint', chatId, epoch: Number(chat.membershipEpoch) });
    }
    let after = payload.afterSession ?? 0;
    for (;;) {
      if (await presenceRebuilding(deps)) {
        const now = await clock.now();
        return later(new Date(now.getTime() + env.PRESENCE_GRACE_MS));
      }
      const page = await eligibleDevices(db, message, after, env.FANOUT_BATCH_SIZE);
      const last = page.at(-1);
      if (!last) return done;
      const online = await onlineSessions(
        deps,
        page.map((target) => target.id),
      );
      const offline = page.filter((target) => !online.has(target.id));
      if (offline.length > 0) {
        const now = await clock.now();
        await addToWindows(db, message, offline, env.PUSH_GROUP_WINDOW_MS, now);
      }
      after = Number(last.id);
      await progress({ chatId, seq, afterSession: after });
    }
  },
};
