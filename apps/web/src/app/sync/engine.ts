import type { Bootstrap } from '@messenger/shared/schemas/api/messages';
import type { Change, SyncPage } from '@messenger/shared/schemas/changes';
import { hasGap } from '@messenger/shared/sync/view';
import type { Replica } from '../../entities/replica';
import { isApiFailure } from '../../shared/api/fetcher';

export interface SyncApi {
  readonly bootstrap: () => Promise<Bootstrap>;
  readonly pull: (cursor: number) => Promise<SyncPage>;
}

export interface EngineDeps {
  readonly api: SyncApi;
  readonly replica: Replica;
  /** Tells the server this device has a chat up to a seq. */
  readonly acknowledge: (chatId: number, seq: number) => void;
}

export interface Engine {
  /** Loads the stored replica and brings it up to date. */
  readonly start: () => Promise<void>;
  /** Fetches everything missed. Concurrent calls share one run. */
  readonly sync: () => Promise<void>;
  /** Applies live changes, and syncs if they reveal a gap. */
  readonly receive: (changes: readonly Change[]) => Promise<void>;
}

export const createEngine = ({ api, replica, acknowledge }: EngineDeps): Engine => {
  let running: Promise<void> | null = null;
  // Set by calls that arrive during a run; an object, as it changes across awaits.
  const asked: { again: boolean } = { again: false };
  const wanted = () => asked.again;
  const acknowledged = new Map<number, number>();

  /** Reports the newest message of others per chat, once. */
  const confirm = (changes: readonly Change[]) => {
    const me = replica.store.get().state.userId;
    const newest = new Map<number, number>();
    for (const change of changes) {
      if (change.type !== 'message' || change.message.senderId === me) continue;
      const { chatId, seq } = change.message;
      newest.set(chatId, Math.max(seq, newest.get(chatId) ?? 0));
    }
    for (const [chatId, seq] of newest) {
      const known = replica.store.get().state.chats[chatId]?.delivery?.secondSeq ?? 0;
      if (seq <= Math.max(known, acknowledged.get(chatId) ?? 0)) continue;
      acknowledged.set(chatId, seq);
      acknowledge(chatId, seq);
    }
  };

  const reload = async () => {
    const snapshot = await api.bootstrap();
    await replica.replace(snapshot.changes, snapshot.cursor);
    confirm(snapshot.changes);
  };

  const pages = async () => {
    for (;;) {
      const page = await api.pull(replica.store.get().state.cursor);
      if (!(await replica.applyPage(page))) {
        await reload();
        continue;
      }
      confirm(page.changes);
      if (!page.hasMore) return;
    }
  };

  const run = async () => {
    do {
      asked.again = false;
      if (!replica.store.get().ready) {
        await reload();
      } else {
        try {
          await pages();
        } catch (error) {
          if (!isApiFailure(error) || error.error.code !== 'SYNC_CURSOR_INVALID') throw error;
          await reload();
        }
      }
    } while (wanted());
  };

  const sync = (): Promise<void> => {
    if (running) asked.again = true;
    running ??= run().finally(() => (running = null));
    return running;
  };

  return {
    start: async () => {
      await replica.load();
      await sync();
    },
    sync,
    receive: async (changes) => {
      if (!replica.store.get().ready) return;
      await replica.apply(changes);
      confirm(changes);
      const { state } = replica.store.get();
      const touched = changes.flatMap((c) => (c.type === 'message' ? [c.message.chatId] : []));
      if (touched.some((chatId) => hasGap(state, chatId))) await sync();
    },
  };
};
