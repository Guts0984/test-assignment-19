import 'fake-indexeddb/auto';
import type { Message } from '@messenger/shared/schemas/entities';
import { describe, expect, it, vi } from 'vitest';
import { createOutbox, type OutboxEntry } from '../../../entities/outbox';
import { openLocalDb } from '../../../shared/idb/database';
import { draftProblem, retried, toEntry } from './compose';
import { classify, createFlusher, type SendApi } from './flush';

let n = 0;
const apiError = (status: number, code: string, retryAfterSeconds?: number) =>
  Object.assign(new Error(code), { status, error: { code, message: code, retryAfterSeconds } });
const setup = async (api: Partial<SendApi> = {}, known = new Set<string>()) => {
  const db = await openLocalDb(`outbox-${(n += 1)}`);
  const outbox = createOutbox(db);
  const sent: OutboxEntry[] = [];
  const retries: number[] = [];
  const state = { online: true };
  const flush = createFlusher({
    outbox,
    api: {
      upload: () => Promise.resolve(70),
      send: (entry) => {
        sent.push(entry);
        return Promise.resolve({ clientMsgId: entry.clientMsgId } as Message);
      },
      ...api,
    },
    delivered: () => Promise.resolve(),
    known: (_chat, id) => known.has(id),
    online: () => state.online,
    retryIn: (ms) => retries.push(ms),
  });
  const add = async (text: string, chatId = 1, at = (n += 1)) => {
    const entry = toEntry({ chatId, text, files: [] }, at);
    await outbox.put(entry);
    return entry;
  };
  return { db, outbox, flush, add, sent, retries, state, known };
};

describe('outbox', () => {
  it('keeps unsent messages across a reload and sends each once, in order', async () => {
    const first = await setup();
    first.state.online = false;
    await first.add('one');
    await first.add('two');
    await first.flush();
    expect(first.sent).toEqual([]);
    // A reload: a new outbox over the same database.
    const reloaded = createOutbox(first.db);
    expect((await reloaded.reload()).map((e) => e.text)).toEqual(['one', 'two']);
    first.state.online = true;
    await Promise.all([first.flush(), first.flush(), first.flush()]);
    expect(first.sent.map((e) => e.text)).toEqual(['one', 'two']);
    expect(await first.db.count('outbox')).toBe(0);
  });

  it('resends with the same client id after a network failure', async () => {
    const ids: string[] = [];
    let fail = true;
    const t = await setup({
      send: (entry) => {
        ids.push(entry.clientMsgId);
        if (!fail) return Promise.resolve({} as Message);
        fail = false;
        return Promise.reject(new TypeError('network'));
      },
    });
    await t.add('a');
    await t.add('b');
    await t.add('other chat', 2);
    await t.flush();
    // The chat stopped at the failure, so order is kept; the other chat went on.
    expect(t.outbox.store.get().map((e) => e.text)).toEqual(['a', 'b']);
    expect(t.retries).toEqual([3000]);
    await t.flush();
    expect(ids[0]).toBe(ids[2]);
    expect(t.outbox.store.get()).toEqual([]);
  });

  it('does not let an unanswered send hold up another chat', async () => {
    const delivered: string[] = [];
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const t = await setup({
      send: async (entry) => {
        if (entry.text === 'stuck') await held;
        delivered.push(entry.text ?? '');
        return {} as Message;
      },
    });
    await t.add('stuck', 1);
    await t.add('free', 2);
    const runs = [t.flush()];
    await vi.waitFor(() => {
      expect(delivered).toEqual(['free']);
    });
    // Written while the other chat is still waiting for its answer.
    await t.add('after stuck', 1);
    await t.add('free too', 2);
    runs.push(t.flush());
    await vi.waitFor(() => {
      expect(delivered).toEqual(['free', 'free too']);
    });
    release();
    await Promise.all(runs);
    expect(delivered).toEqual(['free', 'free too', 'stuck', 'after stuck']);
    expect(t.outbox.store.get()).toEqual([]);
  });

  it('marks a refused message failed and lets the rest go', async () => {
    const t = await setup({
      send: (entry) =>
        entry.text === 'bad'
          ? Promise.reject(apiError(403, 'CHAT_BLOCKED'))
          : Promise.resolve({} as Message),
    });
    const bad = await t.add('bad');
    await t.add('good');
    await t.flush();
    const [left] = t.outbox.store.get();
    expect(left).toMatchObject({ clientMsgId: bad.clientMsgId, status: 'failed' });
    expect(left?.error).toContain('CHAT_BLOCKED');
    await t.flush();
    expect(t.outbox.store.get()).toHaveLength(1);
    expect(retried(left as OutboxEntry)).toMatchObject({
      status: 'sending',
      clientMsgId: bad.clientMsgId,
    });
  });

  it('does not upload a file twice when sending fails after the upload', async () => {
    let uploads = 0;
    let fail = true;
    const t = await setup({
      upload: () => Promise.resolve((uploads += 1)),
      send: () => {
        if (!fail) return Promise.resolve({} as Message);
        fail = false;
        return Promise.reject(apiError(503, 'SERVICE_UNAVAILABLE'));
      },
    });
    const files = [new File(['x'], 'x.txt')];
    await t.outbox.put(toEntry({ chatId: 1, text: '', files }, 1));
    await t.flush();
    await t.flush();
    expect(uploads).toBe(1);
  });

  it('drops an entry that sync already showed as sent', async () => {
    const t = await setup();
    const entry = await t.add('a');
    t.known.add(entry.clientMsgId);
    await t.flush();
    expect(t.sent).toEqual([]);
    expect(t.outbox.store.get()).toEqual([]);
  });

  it.each([
    [apiError(429, 'RATE_LIMITED', 7), 'transient'],
    [apiError(429, 'SLOW_MODE', 7), 'permanent'],
    [apiError(401, 'UNAUTHENTICATED'), 'transient'],
    [apiError(500, 'INTERNAL'), 'transient'],
    [apiError(404, 'CHAT_NOT_FOUND'), 'permanent'],
    [apiError(400, 'VALIDATION_FAILED'), 'permanent'],
    [new TypeError('offline'), 'transient'],
  ])('classifies %o', (error, kind) => {
    expect(classify(error).kind).toBe(kind);
  });

  it('checks a draft before it is queued', () => {
    const limits = { maxBytes: 4, maxFiles: 1 };
    const draft = { chatId: 1, text: ' \u200B ', files: [] };
    expect(draftProblem(draft, limits)).toMatch(/Write/);
    const file = new File(['12345'], 'big');
    expect(draftProblem({ ...draft, files: [file] }, limits)).toMatch(/larger/);
    expect(draftProblem({ ...draft, text: 'ok' }, limits)).toBeNull();
  });
});
