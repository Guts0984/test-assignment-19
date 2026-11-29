import { REALTIME_EVENT, type Realtime as Message } from '@messenger/shared/realtime/messages';
import { deliveredKey } from '@messenger/shared/realtime/messages';
import type { Redis } from 'ioredis';
import type { Server } from 'socket.io';
import type { Realtime } from '../../../infra/late-bound';
import type { Hub } from './hub';

const DELIVERED_TTL_S = 600;

export interface Broadcaster {
  /** Handles the message here and sends it to the other copies. */
  readonly send: (message: Message) => void;
  /** Resolves once the other copies have applied it, or after the timeout. */
  readonly sendAndWait: (message: Message) => Promise<void>;
}

const ACK_TIMEOUT_MS = 2500;

const within = async (ms: number, work: Promise<unknown>): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise((done) => {
    timer = setTimeout(done, ms);
  });
  await Promise.race([work.catch(() => undefined), timeout]);
  clearTimeout(timer);
};

/**
 * While Redis is unreachable only this copy's connections are served: the adapter would
 * queue every publish and never answer. The epoch gate, session checks and sync cover
 * what the other copies miss.
 */
export const createBroadcaster = (server: Server, hub: Hub, redis: Redis): Broadcaster => {
  const here = (message: Message) => hub.handle(message).catch(() => undefined);
  const reachable = () => redis.status === 'ready';
  return {
    send: (message) => {
      void here(message);
      if (reachable()) server.serverSideEmit(REALTIME_EVENT, message);
    },
    sendAndWait: async (message) => {
      await here(message);
      if (!reachable()) return;
      await within(ACK_TIMEOUT_MS, server.serverSideEmitWithAck(REALTIME_EVENT, message));
    },
  };
};

/** The application-facing publisher on top of the cross-copy broadcaster. */
export const createRealtime = (broadcast: Broadcaster, redis: Redis): Realtime => ({
  publisher: {
    toChat: (chatId, epoch, changes) => {
      broadcast.send({ type: 'chat', chatId, epoch, changes: [...changes] });
      // Tells the worker that redelivery of this message is unnecessary.
      for (const change of changes) {
        if (change.type !== 'message') continue;
        const key = deliveredKey(chatId, change.message.seq);
        void redis.set(key, '1', 'EX', DELIVERED_TTL_S).catch(() => undefined);
      }
    },
    hintChat: (chatId, epoch) => {
      broadcast.send({ type: 'hint', chatId, epoch });
    },
    hintUser: (userId) => {
      broadcast.send({ type: 'user', userId });
    },
    joined: (chatId, userIds) =>
      broadcast.sendAndWait({ type: 'joined', chatId, userIds: [...userIds] }),
    removed: (chatId, userId, epoch) =>
      broadcast.sendAndWait({ type: 'removed', chatId, userId, epoch }),
  },
  sessions: {
    revoked: async (sessionIds) => {
      if (sessionIds.length === 0) return;
      await broadcast.sendAndWait({ type: 'revoked', sessionIds: sessionIds.map(Number) });
    },
  },
});
