import type { Bootstrap, History } from '@messenger/shared/schemas/api/messages';
import { syncPageSchema } from '@messenger/shared/schemas/changes';
import {
  applyChanges,
  applySyncPage,
  dropHistory,
  extendWindow,
  rejoinedChats,
} from '@messenger/shared/sync/merge';
import { emptyState, type DeviceState } from '@messenger/shared/sync/state';
import { snapshot, totalUnread } from '@messenger/shared/sync/view';
import type { Reply } from './client';
import { expectStatus, type Device } from './users';

export interface Headless {
  readonly state: () => DeviceState;
  readonly bootstrap: () => Promise<void>;
  /** Applies pages until the device is current. Returns how many resets happened. */
  readonly sync: () => Promise<{ resets: number; pages: number }>;
  readonly loadHistory: (chatId: number, query?: string) => Promise<History>;
  readonly snapshot: () => ReturnType<typeof snapshot>;
  readonly totalUnread: () => number;
}

/**
 * A device without a screen, built on the same merge functions as the web client.
 * `fetch` may fail or be cut: the state only ever advances by whole pages.
 */
export const createHeadless = (
  device: Device,
  fetch: (path: string) => Promise<Reply> = (path) => device.api.get(path),
): Headless => {
  let state = emptyState(device.user.id);
  const bootstrap = async () => {
    const body = expectStatus<Bootstrap>(await fetch('/api/sync/bootstrap'), 200);
    state = { ...applyChanges(emptyState(device.user.id), body.changes), cursor: body.cursor };
  };
  return {
    state: () => state,
    bootstrap,
    sync: async () => {
      let resets = 0;
      for (let pages = 1; ; pages += 1) {
        const reply = await fetch(`/api/sync?cursor=${state.cursor}`);
        const page = syncPageSchema.parse(expectStatus(reply, 200));
        const outcome = applySyncPage(state, page);
        if (outcome.kind === 'reset') {
          resets += 1;
          await bootstrap();
          continue;
        }
        // A new membership period leaves holes in what was cached before.
        state = rejoinedChats(state, outcome.state).reduce(dropHistory, outcome.state);
        if (!outcome.hasMore) return { resets, pages };
      }
    },
    loadHistory: async (chatId, query = '') => {
      const page = expectStatus<History>(await fetch(`/api/chats/${chatId}/messages${query}`), 200);
      state = applyChanges(state, [
        ...page.messages.map((message) => ({ type: 'message' as const, message })),
        ...page.myReactions.map((r) => ({ type: 'myReaction' as const, chatId, ...r })),
      ]);
      const first = page.messages[0];
      if (first) state = extendWindow(state, chatId, page.hasMoreBefore ? first.seq : 1);
      return page;
    },
    snapshot: () => snapshot(state),
    totalUnread: () => totalUnread(state),
  };
};
