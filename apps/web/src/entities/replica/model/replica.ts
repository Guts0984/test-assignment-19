import type { Change, SyncPage } from '@messenger/shared/schemas/changes';
import type { Message } from '@messenger/shared/schemas/entities';
import { extendWindow } from '@messenger/shared/sync/merge';
import { emptyState, type DeviceState } from '@messenger/shared/sync/state';
import { createStore, type Store } from '../../../shared/lib/store';
import type { LocalDb } from '../../../shared/idb/database';
import { outsideUpdates, step, type Outside } from './apply';
import { loadState, persist, persistWindow, replaceState } from './storage';

export interface Snapshot {
  /** False until the stored replica or a first snapshot is loaded. */
  readonly ready: boolean;
  readonly state: DeviceState;
  /** Changes to messages older than the device keeps, since it started. */
  readonly outside: Outside;
  /** Grows when everything was loaded anew: pages fetched before may be stale. */
  readonly generation: number;
}

export interface Replica {
  readonly store: Store<Snapshot>;
  /** Loads what the device has; false when it has nothing yet. */
  readonly load: () => Promise<boolean>;
  /** Applies live changes. They never move the sync cursor. */
  readonly apply: (changes: readonly Change[]) => Promise<void>;
  /** Applies a sync page; false when the server ordered a reload instead. */
  readonly applyPage: (page: SyncPage) => Promise<boolean>;
  readonly replace: (changes: readonly Change[], cursor: number) => Promise<void>;
  /** Stores the newest history page of a chat, so it can be read offline. */
  readonly remember: (
    chatId: number,
    messages: readonly Message[],
    reachesStart: boolean,
  ) => Promise<void>;
}

export const createReplica = (db: LocalDb, userId: number): Replica => {
  const store = createStore<Snapshot>({
    ready: false,
    state: emptyState(userId),
    outside: {},
    generation: 0,
  });
  let tail: Promise<unknown> = Promise.resolve();
  /** Writes happen one at a time, in the order they were asked for. */
  const queue = <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task, task);
    tail = result.catch(() => undefined);
    return result;
  };
  const commit = async (changes: readonly Change[], cursor?: number) => {
    await persist(db, userId, changes, cursor);
    store.set(({ ready, state, outside, generation }) => {
      const next = step(state, changes);
      return {
        ready,
        generation,
        state: { ...next, cursor: Math.max(next.cursor, cursor ?? 0) },
        outside: outsideUpdates(outside, changes, next),
      };
    });
  };
  return {
    store,
    load: () =>
      queue(async () => {
        const stored = await loadState(db, userId);
        if (stored) store.set((all) => ({ ...all, ready: true, state: stored, outside: {} }));
        return stored !== null;
      }),
    apply: (changes) => queue(() => commit(changes)),
    applyPage: (page) =>
      queue(async () => {
        if (page.reset) return false;
        await commit(page.changes, page.cursor);
        return true;
      }),
    replace: (changes, cursor) =>
      queue(async () => {
        const state = { ...step(emptyState(userId), changes), cursor };
        await replaceState(db, state);
        store.set(({ generation }) => ({
          ready: true,
          state,
          outside: {},
          generation: generation + 1,
        }));
      }),
    remember: (chatId, messages, reachesStart) =>
      queue(async () => {
        await commit(messages.map((message) => ({ type: 'message', message })));
        const first = reachesStart ? 1 : messages[0]?.seq;
        if (first === undefined) return;
        store.set((all) => ({ ...all, state: extendWindow(all.state, chatId, first) }));
        await persistWindow(db, chatId, store.get().state.chats[chatId]?.windowStart ?? null);
      }),
  };
};
