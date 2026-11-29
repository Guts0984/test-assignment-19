import type { Db } from '@messenger/db/client';
import type { Presence } from '@messenger/shared/schemas/socket';
import type { Socket } from 'socket.io';
import {
  blocksAgainst,
  factsOf,
  presenceFor,
  sharingChats,
  sharingPairs,
  shownTo,
} from '../../presence/presence.view';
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
      if (watched.size === 0) return;
      // One look at everyone watched, whatever the number of watchers.
      const people = [...new Set([...watched.values()].flatMap((known) => [...known.keys()]))];
      const watching = [...new Set([...watched.keys()].map((s) => dataOf(s).userId))];
      const facts = new Map((await factsOf(db, store, people)).map((f) => [f.userId, f]));
      const blocks = await blocksAgainst(db, people, watching);
      const changed = [...watched].flatMap(([socket, known]) => {
        const watcherId = dataOf(socket).userId;
        return [...known].flatMap(([id, told]) => {
          const one = facts.get(id);
          const presence = one && shownTo(one, blocks.has(`${id}:${watcherId}`));
          if (!presence || fingerprint(presence) === told) return [];
          return [{ socket, known, watcherId, presence }];
        });
      });
      const sharing = await sharingPairs(
        db,
        changed.map((c) => [c.watcherId, c.presence.userId] as const),
      );
      for (const { socket, known, watcherId, presence } of changed) {
        // The connection may have left, or chosen other people, meanwhile.
        if (watched.get(socket) !== known) continue;
        if (!sharing.has(`${watcherId}:${presence.userId}`)) continue;
        known.set(presence.userId, fingerprint(presence));
        socket.emit('presence', presence);
      }
    },
  };
};
