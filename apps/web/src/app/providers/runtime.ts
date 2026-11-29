import type { Me } from '@messenger/shared/schemas/api/auth';
import { bootstrapSchema, sentSchema } from '@messenger/shared/schemas/api/messages';
import { syncPageSchema } from '@messenger/shared/schemas/changes';
import { publicEnv } from '../../config/env.public';
import { createOutbox, type OutboxEntry, type OutboxPort } from '../../entities/outbox';
import {
  addTypist,
  presenceStore,
  typingStore,
  type Realtime,
  watchedIds,
} from '../../entities/presence';
import { createReplica, type Replica } from '../../entities/replica';
import { createFlusher } from '../../features/send-message';
import { messagesSend } from '../../shared/api/generated/messages/messages';
import { syncBootstrap, syncPull } from '../../shared/api/generated/sync/sync';
import { uploadFile } from '../../shared/api/upload';
import { accessToken } from '../../shared/auth/session';
import type { LocalDb } from '../../shared/idb/database';
import { connect } from '../../shared/socket/connect';
import { createEngine } from '../sync/engine';
import { registerPush } from './push';

export interface Runtime {
  readonly replica: Replica;
  readonly outbox: OutboxPort;
  readonly realtime: Realtime;
  readonly stop: () => void;
}

const SYNC_EVERY_MS = 60_000;
const quietly = (work: Promise<unknown>) => void work.catch(() => undefined);

const sendEntry = async (entry: OutboxEntry) => {
  const body = {
    clientMsgId: entry.clientMsgId,
    ...(entry.forwardFrom ? { forwardFrom: entry.forwardFrom } : {}),
    ...(entry.text === undefined ? {} : { text: entry.text }),
    ...(entry.replyToSeq === undefined ? {} : { replyToSeq: entry.replyToSeq }),
    ...(entry.attachmentIds.length > 0 ? { attachmentIds: entry.attachmentIds } : {}),
  };
  return sentSchema.parse(await messagesSend(entry.chatId, body)).message;
};

/**
 * Everything that lives while a user is signed in: the replica, the sync engine, the
 * outbox sender and the socket.
 */
export const startRuntime = (db: LocalDb, me: Me): Runtime => {
  const replica = createReplica(db, me.id);
  const outbox = createOutbox(db);
  let watching: readonly (readonly number[])[] = [];
  let stopped = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const after = (ms: number, task: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!stopped) task();
    }, ms);
    timers.add(timer);
  };

  const flush = createFlusher({
    outbox,
    api: {
      upload: async (blob, name) => (await uploadFile(blob, name)).fileId,
      send: sendEntry,
    },
    delivered: (message) => replica.apply([{ type: 'message', message }]),
    known: (chatId, clientMsgId) =>
      Object.values(replica.store.get().state.chats[chatId]?.messages ?? {}).some(
        (m) => m.senderId === me.id && m.clientMsgId === clientMsgId,
      ),
    online: () => !stopped && navigator.onLine && accessToken() !== null,
    retryIn: (ms) => after(ms, () => quietly(flush())),
  });

  const acknowledge = (chatId: number, seq: number) =>
    quietly(connection.emit('delivered', { chatId, seq }));
  const engine = createEngine({
    replica,
    acknowledge,
    api: {
      bootstrap: async () => bootstrapSchema.parse(await syncBootstrap()),
      pull: async (cursor) => syncPageSchema.parse(await syncPull({ cursor: String(cursor) })),
    },
  });

  let pending = false;
  /** Several hints close together become one sync, spread out across devices. */
  const syncSoon = () => {
    if (pending) return;
    pending = true;
    after(100 + Math.random() * 300, () => {
      pending = false;
      quietly(engine.sync().then(flush));
    });
  };
  const watchNow = () =>
    quietly(
      connection.emit('presence.watch', { userIds: watchedIds(watching, 200) }).then((reply) => {
        const seen = (reply as { presence?: { userId: number }[] } | null)?.presence ?? [];
        presenceStore.set((all) => ({
          ...all,
          ...Object.fromEntries(seen.map((p) => [p.userId, p])),
        }));
      }),
    );

  let watchQueued = false;
  /** One message for all the parts of a screen that change together. */
  const watchSoon = () => {
    if (watchQueued) return;
    watchQueued = true;
    queueMicrotask(() => {
      watchQueued = false;
      if (!stopped) watchNow();
    });
  };

  const connection = connect(publicEnv.NEXT_PUBLIC_SOCKET_URL, accessToken, {
    changes: ({ changes }) => quietly(engine.receive(changes)),
    sync: syncSoon,
    typing: (event) => {
      typingStore.set((all) => addTypist(all, event, Date.now()));
      after(event.expiresInMs, () => typingStore.set((all) => ({ ...all })));
    },
    presence: (presence) => presenceStore.set((all) => ({ ...all, [presence.userId]: presence })),
  });
  connection.socket.on('connect', () => {
    watchNow();
    syncSoon();
  });
  connection.socket.on('disconnect', (reason) => {
    // The server closed it (ended device, ban): ask again; a refresh decides.
    if (reason === 'io server disconnect') after(1000, () => connection.socket.connect());
  });
  connection.socket.on('connect_error', () => {
    quietly(engine.sync());
    if (!connection.socket.active) after(3000, () => connection.socket.connect());
  });

  const resume = () => {
    quietly(engine.sync().then(flush));
    if (!connection.socket.connected) connection.socket.connect();
  };
  // A connection may outlive the network by minutes; offline is offline at once.
  const pause = () => connection.socket.disconnect();
  window.addEventListener('online', resume);
  window.addEventListener('offline', pause);
  const interval = setInterval(syncSoon, SYNC_EVERY_MS);

  // The stored replica shows at once; the network brings it up to date.
  quietly(outbox.reload());
  quietly(engine.start().then(flush));
  quietly(registerPush(db));

  let lastTyped = 0;
  return {
    replica,
    outbox: { outbox, flush: () => quietly(flush()) },
    realtime: {
      watch: (userIds) => {
        watching = [...watching, userIds];
        watchSoon();
        return () => {
          watching = watching.filter((group) => group !== userIds);
          watchSoon();
        };
      },
      typing: (chatId) => {
        if (Date.now() - lastTyped < 2000) return;
        lastTyped = Date.now();
        quietly(connection.emit('typing', { chatId }));
      },
    },
    stop: () => {
      stopped = true;
      clearInterval(interval);
      for (const timer of timers) clearTimeout(timer);
      window.removeEventListener('online', resume);
      window.removeEventListener('offline', pause);
      connection.close();
    },
  };
};
