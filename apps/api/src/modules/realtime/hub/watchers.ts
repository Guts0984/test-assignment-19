import type { Db } from '@messenger/db/client';
import type { Presence } from '@messenger/shared/schemas/socket';
import type { Socket } from 'socket.io';
import {
  blocksAgainst,
  factsOf,
  presenceFor,
  sameFacts,
  sharingChats,
  sharingPairs,
  shownTo,
  type Facts,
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
  /** Who watches a person: a change concerns these connections only. */
  const audience = new Map<number, Set<Socket>>();
  let lastFacts = new Map<number, Facts>();
  let lastBlocks: ReadonlySet<string> = new Set();
  const remove = (socket: Socket) => {
    for (const id of watched.get(socket)?.keys() ?? []) {
      const others = audience.get(id);
      others?.delete(socket);
      if (others?.size === 0) audience.delete(id);
    }
    watched.delete(socket);
  };
  const tell = async (socket: Socket, userIds: readonly number[]) => {
    const { userId } = dataOf(socket);
    return presenceFor(db, store, userId, await sharingChats(db, userId, userIds));
  };
  return {
    watch: async (socket, userIds) => {
      const seen = await tell(socket, userIds);
      const known = new Map(userIds.map((id) => [id, '']));
      for (const presence of seen) known.set(presence.userId, fingerprint(presence));
      remove(socket);
      if (!socket.connected) return seen;
      watched.set(socket, known);
      for (const id of known.keys()) {
        const others = audience.get(id) ?? new Set<Socket>();
        audience.set(id, others.add(socket));
        // A refresh may have run meanwhile: the next one looks at this person again.
        lastFacts.delete(id);
      }
      return seen;
    },
    forget: remove,
    refresh: async () => {
      if (watched.size === 0) return;
      // One look at everyone watched, then only at those something changed for.
      const people = [...audience.keys()];
      const watching = [...new Set([...watched.keys()].map((s) => dataOf(s).userId))];
      const facts = new Map((await factsOf(db, store, people)).map((f) => [f.userId, f]));
      const blocks = await blocksAgainst(db, people, watching);
      const moved = new Set(
        [...facts.values()]
          .filter((f) => !sameFacts(lastFacts.get(f.userId), f))
          .map((f) => f.userId),
      );
      for (const pair of new Set([...blocks, ...lastBlocks])) {
        if (blocks.has(pair) !== lastBlocks.has(pair)) moved.add(Number(pair.split(':')[0]));
      }
      lastFacts = facts;
      lastBlocks = blocks;
      const changed = [...moved].flatMap((id) => {
        const one = facts.get(id);
        if (!one) return [];
        return [...(audience.get(id) ?? [])].flatMap((socket) => {
          const known = watched.get(socket);
          const watcherId = dataOf(socket).userId;
          const presence = shownTo(one, blocks.has(`${id}:${watcherId}`));
          if (!known || known.get(id) === fingerprint(presence)) return [];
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
        if (!sharing.has(`${watcherId}:${presence.userId}`)) {
          // They may share a chat later: looked at again then.
          lastFacts.delete(presence.userId);
          continue;
        }
        known.set(presence.userId, fingerprint(presence));
        socket.emit('presence', presence);
      }
    },
  };
};
