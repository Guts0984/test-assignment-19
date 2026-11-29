import 'fake-indexeddb/auto';
import type { Change, SyncPage } from '@messenger/shared/schemas/changes';
import type { Message } from '@messenger/shared/schemas/entities';
import { describe, expect, it } from 'vitest';
import { createReplica } from '../../entities/replica';
import { openLocalDb } from '../../shared/idb/database';
import { createEngine, type SyncApi } from './engine';

const message = (seq: number, senderId = 2) =>
  ({
    id: seq,
    chatId: 1,
    seq,
    senderId,
    senderName: 'x',
    clientMsgId: '00000000-0000-4000-8000-000000000000',
    text: `${seq}`,
    state: 'active',
    version: 1,
    rev: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    editedAt: null,
    replyTo: null,
    forwardedFrom: null,
    attachments: [],
    reactions: {},
    mentions: [],
    linkPreview: null,
  }) satisfies Message;
const chat: Change[] = [
  {
    type: 'chat',
    chat: {
      id: 1,
      rev: 1,
      type: 'group',
      title: 'g',
      peer: null,
      photoFileId: null,
      historyVisible: true,
      slowModeSeconds: 0,
      memberCount: 2,
      lastSeq: 0,
      pinnedSeqs: [],
    },
  },
  {
    type: 'self',
    self: {
      chatId: 1,
      rev: 1,
      role: 'member',
      mutedForever: false,
      mutedUntil: null,
      historyFromSeq: 0,
      joinedSeq: 0,
    },
  },
  { type: 'unread', chatId: 1, count: 0, upToSeq: 0, readUpTo: 0, at: 1 },
];
const page = (cursor: number, changes: Change[], extra: Partial<SyncPage> = {}): SyncPage => ({
  reset: false,
  changes,
  cursor,
  hasMore: false,
  ...extra,
});

let n = 0;
const setup = async (api: Partial<SyncApi>) => {
  const replica = createReplica(await openLocalDb(`engine-${(n += 1)}`), 1);
  const acks: [number, number][] = [];
  const calls: string[] = [];
  const engine = createEngine({
    replica,
    acknowledge: (chatId, seq) => acks.push([chatId, seq]),
    api: {
      bootstrap: () => {
        calls.push('bootstrap');
        return Promise.resolve({ cursor: 10, changes: chat });
      },
      pull: (cursor) => {
        calls.push(`pull ${cursor}`);
        return Promise.resolve(page(cursor, []));
      },
      ...api,
    },
  });
  return { engine, replica, acks, calls };
};

describe('sync engine', () => {
  it('loads a snapshot on a new device, then only pulls', async () => {
    const t = await setup({});
    await t.engine.start();
    await t.engine.sync();
    expect(t.calls).toEqual(['bootstrap', 'pull 10']);
  });

  it('follows pages and acknowledges others` messages once', async () => {
    const answers = [
      page(11, [{ type: 'message', message: message(1) }], { hasMore: true }),
      page(12, [{ type: 'message', message: message(2, 1) }]),
      page(12, []),
    ];
    const t = await setup({ pull: () => Promise.resolve(answers.shift() as SyncPage) });
    await t.engine.start();
    await t.engine.sync();
    await t.engine.receive([{ type: 'message', message: message(1) }]);
    expect(t.replica.store.get().state.cursor).toBe(12);
    expect(t.acks).toEqual([[1, 1]]);
  });

  it('reloads when told to, and when its cursor is not recognised', async () => {
    const answers: (() => Promise<SyncPage>)[] = [
      () => Promise.resolve(page(0, [], { reset: true })),
      () => Promise.resolve(page(10, [])),
      () => {
        const error = { code: 'SYNC_CURSOR_INVALID', message: 'x' };
        return Promise.reject(Object.assign(new Error('refused'), { status: 400, error }));
      },
    ];
    const t = await setup({ pull: () => (answers.shift() as () => Promise<SyncPage>)() });
    await t.engine.start();
    await t.engine.sync();
    await t.engine.sync();
    expect(t.calls.filter((c) => c === 'bootstrap')).toHaveLength(3);
  });

  it('syncs when a live message reveals a gap', async () => {
    let pulls = 0;
    const t = await setup({
      pull: () => {
        pulls += 1;
        return Promise.resolve(
          page(
            20,
            [1, 2, 3].map((s) => ({ type: 'message', message: message(s) })),
          ),
        );
      },
    });
    await t.engine.start();
    await t.engine.receive([{ type: 'message', message: message(3) }]);
    expect(pulls).toBe(1);
  });

  it('runs once for concurrent requests, and again for one that arrived meanwhile', async () => {
    let active = 0;
    let most = 0;
    let pulls = 0;
    const t = await setup({
      pull: async (cursor) => {
        pulls += 1;
        most = Math.max(most, (active += 1));
        await new Promise((done) => setTimeout(done, 5));
        active -= 1;
        return page(cursor, []);
      },
    });
    await t.engine.start();
    await Promise.all([t.engine.sync(), t.engine.sync(), t.engine.sync()]);
    expect(most).toBe(1);
    expect(pulls).toBe(2);
  });
});
