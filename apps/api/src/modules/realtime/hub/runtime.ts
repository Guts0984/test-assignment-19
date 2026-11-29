import type { Server, Socket } from 'socket.io';
import type { RealtimeSlot } from '../../../infra/late-bound';
import type { Redis } from 'ioredis';
import type { Authenticator } from '../../auth/authenticator';
import type { Deps } from '../../core/deps';
import { createPresenceStore } from '../../presence/presence.store';
import { createKeyedQueue } from '../domain/keyed-queue';
import { createEventBinder } from './client-events';
import { createGate } from './gate';
import { createHandshake } from './handshake';
import { connectionOf, startHeartbeat } from './heartbeat';
import { createHub, type Hub } from './hub';
import { createBroadcaster, createRealtime } from './publisher';
import { createMembership, dataOf, rooms } from './rooms';
import { createWatchers } from './watchers';

export interface RuntimeDeps {
  readonly deps: Deps;
  readonly redis: Redis;
  readonly slot: RealtimeSlot;
  readonly authenticate: Authenticator;
}

export interface Runtime {
  readonly hub: Hub;
  readonly handshake: ReturnType<typeof createHandshake>;
  readonly connected: (socket: Socket) => Promise<void>;
  readonly disconnected: (socket: Socket) => Promise<void>;
  readonly stop: () => void;
}

/** Wires the realtime pieces around one Socket.IO server. */
export const createRuntime = (
  server: Server,
  { deps, redis, slot, authenticate }: RuntimeDeps,
): Runtime => {
  const { db, env, clock } = deps;
  const queue = createKeyedQueue();
  const membership = createMembership(server, db, queue);
  const hub = createHub(server, createGate(server, db, membership, queue), membership);
  const broadcast = createBroadcaster(server, hub, redis);
  slot.attach(createRealtime(broadcast, redis));
  const store = createPresenceStore(redis, env.API_INSTANCE_ID, env.PRESENCE_TTL_MS);
  const watchers = createWatchers(db, store);
  const bind = createEventBinder({ deps, membership, watchers, broadcast });
  const stop = startHeartbeat({
    server,
    db,
    store,
    watchers,
    intervalMs: env.PRESENCE_HEARTBEAT_MS,
  });
  const seen = async (userId: number) => {
    await db.user.update({ where: { id: userId }, data: { lastSeenAt: await clock.now() } });
  };
  return {
    hub,
    handshake: createHandshake(env, deps.limiter, authenticate),
    connected: async (socket) => {
      const { userId, sessionId } = dataOf(socket);
      // Listeners first: the client may speak as soon as it is connected.
      bind(socket);
      try {
        await socket.join([rooms.user(userId), rooms.session(sessionId)]);
        await membership.connect(socket);
        await store.beat([connectionOf(socket)], socket.id).catch(() => undefined);
        await seen(userId);
        // Anything sent before the rooms were joined is fetched through sync.
        socket.emit('sync', {});
      } catch {
        socket.disconnect(true);
      }
    },
    disconnected: async (socket) => {
      watchers.forget(socket);
      await store.drop(connectionOf(socket)).catch(() => undefined);
      await seen(dataOf(socket).userId).catch(() => undefined);
    },
    stop,
  };
};
