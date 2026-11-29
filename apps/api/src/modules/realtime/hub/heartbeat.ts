import { randomUUID } from 'node:crypto';
import type { Db } from '@messenger/db/client';
import type { Server, Socket } from 'socket.io';
import type { Connection, PresenceStore } from '../../presence/presence.store';
import { dataOf } from './rooms';
import type { Watchers } from './watchers';

export const connectionOf = (socket: Socket): Connection => ({
  socketId: socket.id,
  ...dataOf(socket),
});

/** Disconnects connections whose session ended or whose user was banned. */
const closeEnded = async (db: Db, sockets: readonly Socket[]): Promise<void> => {
  if (sockets.length === 0) return;
  const ids = [...new Set(sockets.map((socket) => dataOf(socket).sessionId))];
  const ended = await db.$queryRaw<{ id: bigint }[]>`
    SELECT s.id FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = ANY(${ids}::bigint[]) AND (s.revoked_at IS NOT NULL OR u.banned_at IS NOT NULL)`;
  const gone = new Set(ended.map((row) => Number(row.id)));
  for (const socket of sockets) {
    if (gone.has(dataOf(socket).sessionId)) socket.disconnect(true);
  }
};

export interface HeartbeatDeps {
  readonly server: Server;
  readonly db: Db;
  readonly store: PresenceStore;
  readonly watchers: Watchers;
  readonly intervalMs: number;
}

/**
 * Keeps presence alive, notices Redis data loss (devices are then told to sync), and
 * re-checks sessions against Postgres. Returns a function that stops it.
 */
export const startHeartbeat = ({ server, db, store, watchers, intervalMs }: HeartbeatDeps) => {
  let epoch: string | null = null;
  let running = false;
  const beat = async (): Promise<void> => {
    const sockets = [...server.sockets.sockets.values()];
    await closeEnded(db, sockets);
    const current = await store.beat(sockets.map(connectionOf), randomUUID());
    if (epoch !== null && current !== epoch) server.local.emit('sync', {});
    epoch = current ?? epoch;
    await watchers.refresh();
  };
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    // Redis or Postgres may be away for a while; the next beat tries again.
    void beat()
      .catch(() => undefined)
      .finally(() => (running = false));
  }, intervalMs);
  return () => {
    clearInterval(timer);
  };
};
