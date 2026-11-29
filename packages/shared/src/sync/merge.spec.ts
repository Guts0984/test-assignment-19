import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Change } from '../schemas/changes';
import { applyChanges, applySyncPage } from './merge';
import { ME, operation, runServer } from './server-model.testing';
import { emptyState } from './state';
import { chatUnread, hasGap, snapshot, totalUnread, visibleMessages } from './view';

const operations = fc.array(operation, { maxLength: 40 });
const inOrder = (changes: readonly Change[]) => applyChanges(emptyState(ME), changes);

/** Any permutation, with duplicates, cut into arbitrary batches. */
const delivery = (changes: readonly Change[]) =>
  fc
    .tuple(
      fc.shuffledSubarray([...changes], { minLength: changes.length }),
      fc.array(fc.nat(Math.max(changes.length - 1, 0)), { maxLength: 20 }),
      fc.integer({ min: 1, max: 7 }),
    )
    .map(([shuffled, repeats, size]) => {
      const all = [...shuffled];
      for (const index of repeats) all.splice(index, 0, changes[index] as Change);
      return Array.from({ length: Math.ceil(all.length / size) }, (_, n) =>
        all.slice(n * size, (n + 1) * size),
      );
    });

describe('merge', () => {
  it('converges for any order, duplication and batching', () => {
    fc.assert(
      fc.property(
        operations.chain((ops) => {
          const { changes } = runServer(ops);
          return fc.tuple(fc.constant(changes), delivery(changes));
        }),
        ([changes, batches]) => {
          const state = batches.reduce(applyChanges, emptyState(ME));
          expect(snapshot(state)).toEqual(snapshot(inOrder(changes)));
        },
      ),
      { numRuns: 400 },
    );
  });

  it('shows exactly what the server holds', () => {
    fc.assert(
      fc.property(operations, (ops) => {
        const { changes, chats, unreadOf } = runServer(ops);
        const state = inOrder(changes);
        for (const model of chats) {
          const id = model.chat.id;
          const shown = visibleMessages(state, id);
          const truth = model.member
            ? [...model.messages.values()].filter((m) => !model.hidden.has(m.seq))
            : [];
          expect(shown.map((m) => [m.seq, m.text, m.state])).toEqual(
            truth.map((m) => [m.seq, m.text, m.state]),
          );
          expect(chatUnread(state, id)).toBe(model.member ? unreadOf(model) : 0);
        }
        expect(totalUnread(state)).toBe(
          chats.reduce((sum, m) => sum + (m.member ? unreadOf(m) : 0), 0),
        );
      }),
      { numRuns: 400 },
    );
  });

  it('keeps no text of a deleted message anywhere, even inside quotes', () => {
    // Few chats and mostly sends and deletes, so quotes of deleted messages are common.
    const quoting = fc.array(
      fc.record({
        kind: fc.constantFrom('send' as const, 'delete' as const),
        chat: fc.constant(0),
        sender: fc.constant(2 as const),
        pick: fc.nat(9),
      }),
      { minLength: 6, maxLength: 20 },
    );
    let quotesOfDeleted = 0;
    fc.assert(
      fc.property(
        quoting.chain((ops) => {
          const { changes } = runServer(ops);
          return delivery(changes);
        }),
        (batches) => {
          const state = batches.reduce(applyChanges, emptyState(ME));
          for (const slot of Object.values(state.chats)) {
            for (const message of Object.values(slot.messages)) {
              if (message.state === 'deleted') expect(message.text).toBeNull();
              const quoted = message.replyTo && slot.messages[message.replyTo.seq];
              if (quoted && quoted.state === 'deleted') {
                quotesOfDeleted += 1;
                expect(message.replyTo.snippet).toBeNull();
              }
            }
          }
        },
      ),
      { numRuns: 300 },
    );
    expect(quotesOfDeleted).toBeGreaterThan(50);
  });

  it('keeps the newest settings and blocks whatever the order', () => {
    const changes: Change[] = [
      { type: 'settings', hideLastSeen: true, rev: 2 },
      { type: 'settings', hideLastSeen: false, rev: 3 },
      { type: 'block', userId: 5, blocked: true, rev: 1 },
      { type: 'block', userId: 5, blocked: false, rev: 2 },
    ];
    for (const order of [changes, [...changes].reverse(), [...changes, ...changes]]) {
      const state = applyChanges(emptyState(ME), order);
      expect(state.settings).toEqual({ hideLastSeen: false, rev: 3 });
      expect(state.blocks[5]).toEqual({ blocked: false, rev: 2 });
    }
  });

  it('does not mutate its input', () => {
    const { changes } = runServer([{ kind: 'send', chat: 0, sender: 2, pick: 0 }]);
    const before = inOrder(changes.slice(0, -2));
    const copy = structuredClone(before);
    applyChanges(before, changes);
    expect(before).toEqual(copy);
  });

  it('counts live messages on top of the server count until a gap', () => {
    const send = { kind: 'send', chat: 0, sender: 2, pick: 1 } as const;
    const { changes } = runServer([send, send, send]);
    const messages = changes.filter((c) => c.type === 'message');
    const base = inOrder(changes.filter((c) => c.type === 'chat' || c.type === 'self'));
    const [first, , third] = messages as [Change, Change, Change];
    expect(chatUnread(applyChanges(base, [first]), 10)).toBe(1);
    const gapped = applyChanges(base, [first, third]);
    expect(chatUnread(gapped, 10)).toBe(1);
    expect(hasGap(applyChanges(inOrder(changes.slice(0, 6)), [third]), 10)).toBe(true);
  });

  it('advances the cursor only forward and signals a reset', () => {
    const start = { ...emptyState(ME), cursor: 10 };
    const stale = applySyncPage(start, { reset: false, changes: [], cursor: 4, hasMore: false });
    expect(stale).toMatchObject({ kind: 'applied', state: { cursor: 10 } });
    const reload = { reset: true, changes: [], cursor: 0, hasMore: false };
    expect(applySyncPage(start, reload)).toEqual({ kind: 'reset' });
  });
});
