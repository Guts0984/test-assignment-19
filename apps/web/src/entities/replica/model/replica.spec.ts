import 'fake-indexeddb/auto';
import type { Change } from '@messenger/shared/schemas/changes';
import type { Message } from '@messenger/shared/schemas/entities';
import { snapshot } from '@messenger/shared/sync/view';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { openLocalDb } from '../../../shared/idb/database';
import { WINDOW_LIMIT } from './apply';
import { createReplica } from './replica';

const message = (seq: number, rev = 1, text = `m${seq}`): Message => ({
  id: seq,
  chatId: 1,
  seq,
  senderId: 2,
  senderName: 'b',
  clientMsgId: '00000000-0000-4000-8000-000000000000',
  text,
  state: 'active',
  version: rev,
  rev,
  createdAt: '2026-01-01T00:00:00.000Z',
  editedAt: null,
  replyTo: null,
  forwardedFrom: null,
  attachments: [],
  reactions: {},
  mentions: [],
  linkPreview: null,
});
const base: Change[] = [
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
];
let n = 0;
const database = () => openLocalDb(`test-${(n += 1)}`);

describe('replica storage', () => {
  it('survives a reload with the same view and cursor', async () => {
    const db = await database();
    const first = createReplica(db, 1);
    await first.replace(base, 5);
    await first.apply([{ type: 'message', message: message(1) }]);
    await first.applyPage({
      reset: false,
      cursor: 9,
      hasMore: false,
      changes: [
        { type: 'message', message: message(2) },
        { type: 'unread', chatId: 1, count: 2, upToSeq: 2, readUpTo: 0, at: 9 },
        { type: 'block', userId: 3, blocked: true, rev: 1 },
      ],
    });
    const second = createReplica(db, 1);
    expect(await second.load()).toBe(true);
    expect(second.store.get().state.cursor).toBe(9);
    expect(snapshot(second.store.get().state)).toEqual(snapshot(first.store.get().state));
    expect(second.store.get().state.blocks).toEqual({ 3: { blocked: true, rev: 1 } });
  });

  it('has nothing on a new device and keeps the order to reload', async () => {
    const replica = createReplica(await database(), 1);
    expect(await replica.load()).toBe(false);
    const reload = { reset: true, changes: [], cursor: 0, hasMore: false };
    expect(await replica.applyPage(reload)).toBe(false);
  });

  it('converges when two tabs write the same changes in any order', async () => {
    const changes: Change[] = [1, 2, 3].flatMap((seq) => [
      { type: 'message', message: message(seq) },
      { type: 'message', message: message(seq, 2, `edited ${seq}`) },
    ]);
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(changes, { minLength: changes.length }),
        fc.shuffledSubarray(changes, { minLength: changes.length }),
        async (one, two) => {
          const db = await database();
          const [a, b] = [createReplica(db, 1), createReplica(db, 1)];
          await a.replace(base, 0);
          await b.load();
          await Promise.all([
            ...one.map((change) => a.apply([change])),
            ...two.map((change) => b.apply([change])),
          ]);
          const stored = createReplica(db, 1);
          await stored.load();
          const texts = snapshot(stored.store.get().state)[0]?.messages.map((m) => m.text);
          expect(texts).toEqual(['edited 1', 'edited 2', 'edited 3']);
        },
      ),
      { numRuns: 25 },
    );
  });

  it('never moves the stored cursor backwards', async () => {
    const db = await database();
    const [a, b] = [createReplica(db, 1), createReplica(db, 1)];
    await a.replace(base, 20);
    await b.applyPage({ reset: false, changes: [], cursor: 3, hasMore: false });
    const reread = createReplica(db, 1);
    await reread.load();
    expect(reread.store.get().state.cursor).toBe(20);
  });

  it('keeps only the newest messages of a chat, also on disk', async () => {
    const db = await database();
    const replica = createReplica(db, 1);
    await replica.replace(base, 0);
    const many = Array.from({ length: WINDOW_LIMIT + 50 }, (_, i) => message(i + 1));
    await replica.apply(many.map((m) => ({ type: 'message', message: m })));
    const slot = replica.store.get().state.chats[1];
    expect(Object.keys(slot?.messages ?? {})).toHaveLength(WINDOW_LIMIT);
    expect(slot?.windowStart).toBe(51);
    expect(await db.count('messages')).toBe(WINDOW_LIMIT);
  });

  it('remembers a deletion of a message too old to be kept', async () => {
    const replica = createReplica(await database(), 1);
    await replica.replace(base, 0);
    const many = Array.from({ length: WINDOW_LIMIT + 50 }, (_, i) => message(i + 1));
    await replica.apply(many.map((m) => ({ type: 'message', message: m })));
    const erased: Message = { ...message(1, 2), text: null, state: 'deleted' };
    await replica.apply([{ type: 'message', message: erased }]);
    expect(replica.store.get().state.chats[1]?.messages[1]).toBeUndefined();
    expect(replica.store.get().outside['1:1']).toEqual(erased);
  });

  it('tells pages loaded before a reload apart', async () => {
    const replica = createReplica(await database(), 1);
    await replica.replace(base, 0);
    const before = replica.store.get().generation;
    await replica.apply([{ type: 'message', message: message(1) }]);
    expect(replica.store.get().generation).toBe(before);
    await replica.replace(base, 5);
    expect(replica.store.get().generation).toBe(before + 1);
  });

  it('erases deleted text from the disk', async () => {
    const db = await database();
    const replica = createReplica(db, 1);
    await replica.replace(base, 0);
    const quoting = {
      ...message(2),
      replyTo: { seq: 1, senderId: 2, senderName: 'b', snippet: 'secret words' },
    };
    await replica.apply([
      { type: 'message', message: message(1, 1, 'secret words') },
      { type: 'message', message: quoting },
    ]);
    const erased: Message = { ...message(1, 2), text: null, state: 'deleted' };
    await replica.apply([{ type: 'message', message: erased }]);
    expect(JSON.stringify(await db.getAll('messages'))).not.toContain('secret words');
  });
});
