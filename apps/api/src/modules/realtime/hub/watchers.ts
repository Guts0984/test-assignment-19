import type { Db } from '@messenger/db/client';
import type { Presence } from '@messenger/shared/schemas/socket';
import type { Socket } from 'socket.io';
import { presenceFor, sharingChats } from '../../presence/presence.view';
import type { PresenceStore } from '../../presence/presence.store';
import { dataOf } from './rooms';

export interface Watchers {
  /** Replaces what a connection watches and returns what it may see now. */
  readonly watch: (socket: Socket, userIds: readonly number[]) => Promise<Presence[]>;
  readonly forget: (socket: Socket) => void;
  /** Sends each connection the watched statuses that changed since it was last told. */
  readonly refresh: () => Promise<void>;
}

const fingerprint = (presence: Presence) => `${presence.online}:${presence.lastSeenAt ?? ''}`;

/**
 * Presence is recomputed on every heartbeat rather than announced by events, so it
 * stays right when a copy dies or Redis loses its data.
 */
export const createWatchers = (db: Db, store: PresenceStore): Watchers => {
  const watched = new Map<Socket, Map<number, string>>();
  const tell = async (socket: Socket, userIds: readonly number[]) => {
    const { userId } = dataOf(socket);
    return presenceFor(db, store, userId, await sharingChats(db, userId, userIds));
  };
  return {
    watch: async (socket, userIds) => {
      const seen = await tell(socket, userIds);
      const known = new Map(userIds.map((id) => [id, '']));
      for (const presence of seen) known.set(presence.userId, fingerprint(presence));
      watched.set(socket, known);
      return seen;
    },
    forget: (socket) => {
      watched.delete(socket);
    },
    refresh: async () => {
      for (const [socket, known] of watched) {
        for (const presence of await tell(socket, [...known.keys()])) {
          if (known.get(presence.userId) === fingerprint(presence)) continue;
          known.set(presence.userId, fingerprint(presence));
          socket.emit('presence', presence);
        }
      }
    },
  };
};
