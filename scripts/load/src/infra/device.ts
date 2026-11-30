import { randomUUID } from 'node:crypto';
import { syncPageSchema, type Change } from '@messenger/shared/schemas/changes';
import { bootstrapSchema } from '@messenger/shared/schemas/api/messages';
import { serverEvents } from '@messenger/shared/schemas/socket';
import { applyChanges, applySyncPage } from '@messenger/shared/sync/merge';
import { emptyState, type DeviceState } from '@messenger/shared/sync/state';
import { hasGap } from '@messenger/shared/sync/view';
import { io, type Socket } from 'socket.io-client';
import type { Api, Reply } from './api';
import type { Recorder } from './recorder';

export interface VirtualDevice {
  readonly userId: number;
  readonly state: () => DeviceState;
  readonly online: () => boolean;
  readonly unsent: () => number;
  readonly signedOut: () => boolean;
  /** Starts with a snapshot, as a new installation does. */
  readonly install: () => Promise<void>;
  readonly connect: () => void;
  /** Cuts the socket and every request in flight. */
  readonly disconnect: () => void;
  readonly sync: () => Promise<void>;
  /** Queues a message; it is sent now or after the next reconnect. */
  readonly write: (chatId: number, text: string) => void;
  readonly flush: () => Promise<void>;
  /** A request that is simply lost when the device is offline or refused. */
  readonly attempt: (method: string, path: string, body?: unknown) => Promise<void>;
}

interface Deps {
  readonly base: string;
  readonly userId: number;
  readonly api: Api;
  readonly recorder: Recorder;
}

interface Pending {
  readonly chatId: number;
  readonly clientMsgId: string;
  readonly text: string;
}

export const createDevice = ({ base, userId, api, recorder }: Deps): VirtualDevice => {
  let state = emptyState(userId);
  let online = false;
  let cut = new AbortController();
  let socket: Socket | null = null;
  let syncing: Promise<void> | null = null;
  let again = false;
  let sending = false;
  let outbox: readonly Pending[] = [];

  const call = (method: string, path: string, body?: unknown): Promise<Reply> =>
    api.call(method, path, body, cut.signal);

  const install = async () => {
    const reply = await api.call('GET', '/api/sync/bootstrap');
    if (reply.status !== 200) throw new Error(`bootstrap answered ${reply.status}`);
    const body = bootstrapSchema.parse(reply.body);
    state = { ...applyChanges(emptyState(userId), body.changes), cursor: body.cursor };
  };

  const pages = async () => {
    while (online) {
      const reply = await call('GET', `/api/sync?cursor=${state.cursor}`);
      recorder.count(`sync page ${reply.status}`);
      if (reply.status !== 200) return;
      const outcome = applySyncPage(state, syncPageSchema.parse(reply.body));
      if (outcome.kind === 'reset') {
        recorder.count('sync reset');
        await install();
        continue;
      }
      state = outcome.state;
      if (!outcome.hasMore) return;
    }
  };

  // Another call may arrive, or the network may be cut, while a run is under way.
  const wanted = (): boolean => again && online;

  const sync = (): Promise<void> => {
    if (syncing) again = true;
    syncing ??= (async () => {
      do {
        again = false;
        await pages().catch(() => {
          recorder.count('sync cut');
        });
      } while (wanted());
    })().finally(() => (syncing = null));
    return syncing;
  };

  const received = (changes: readonly Change[]) => {
    for (const change of changes) {
      if (change.type !== 'message') continue;
      const held = state.chats[change.message.chatId]?.messages[change.message.seq];
      if (!held) recorder.arrived(change.message.clientMsgId, change.message.senderId === userId);
    }
    state = applyChanges(state, changes);
    if (changes.some((c) => 'chatId' in c && hasGap(state, c.chatId))) void sync();
  };

  const flush = async (): Promise<void> => {
    if (sending) return;
    sending = true;
    try {
      while (online) {
        const next = outbox[0];
        if (!next) return;
        const { chatId, clientMsgId, text } = next;
        recorder.sending(clientMsgId);
        const reply = await call('POST', `/api/chats/${chatId}/messages`, { clientMsgId, text });
        // Overload and limits pass: the same id is sent again later.
        if (reply.status === 429 || reply.status >= 500) {
          recorder.count(`send ${reply.status}, retried`);
          return;
        }
        if (reply.status === 200) recorder.accepted(clientMsgId);
        else recorder.refused(reply.status);
        outbox = outbox.slice(1);
      }
    } catch {
      recorder.count('send cut, retried');
    } finally {
      sending = false;
    }
  };

  const connect = () => {
    online = true;
    cut = new AbortController();
    const next = io(base, {
      transports: ['websocket'],
      forceNew: true,
      reconnectionDelayMax: 3000,
      auth: (done) => {
        done({ token: api.token() });
      },
    });
    next.on('connect', () => {
      void sync().then(flush);
    });
    next.on('sync', () => void sync());
    next.on('changes', (payload: unknown) => {
      const parsed = serverEvents.changes.safeParse(payload);
      if (parsed.success) received(parsed.data.changes);
      else recorder.count('unreadable event');
    });
    // An expired access token refuses the handshake: refresh, then try again.
    next.on('connect_error', () => {
      recorder.count('socket refused');
      void api
        .refresh()
        .catch(() => undefined)
        .then(() => {
          setTimeout(
            () => {
              if (socket === next && !next.active && !api.ended()) next.connect();
              // Spread out, so that a crowd does not come back at one moment.
            },
            1000 + Math.random() * 4000,
          );
        });
    });
    socket = next;
  };

  return {
    userId,
    state: () => state,
    online: () => online,
    unsent: () => outbox.length,
    signedOut: api.ended,
    install,
    connect,
    disconnect: () => {
      online = false;
      cut.abort();
      socket?.close();
      socket = null;
    },
    sync,
    write: (chatId, text) => {
      outbox = [...outbox, { chatId, clientMsgId: randomUUID(), text }];
      void flush();
    },
    flush,
    attempt: async (method, path, body) => {
      if (!online) return;
      try {
        const reply = await call(method, path, body);
        recorder.count(`${method} ${reply.status}`);
      } catch {
        recorder.count(`${method} cut`);
      }
    },
  };
};
