import { countUnread } from '@messenger/shared/unread/unread';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addGroup, addMember, addUser, messageData, useTestDb } from './setup';

const { db } = useTestDb();
const now = new Date('2026-01-01T00:00:00Z');

const scenario = fc.record({
  messages: fc.array(
    fc.record({
      sender: fc.integer({ min: 0, max: 3 }),
      deleted: fc.boolean(),
      hidden: fc.boolean(),
    }),
    { maxLength: 25 },
  ),
  readUpTo: fc.nat(25),
  historyFromSeq: fc.nat(10),
  blocked: fc.subarray([0, 1, 2, 3]),
  unblocked: fc.subarray([0, 1, 2, 3]),
});

describe('unread_count', () => {
  it('equals the shared definition counted row by row', async () => {
    const users = await Promise.all(Array.from({ length: 4 }, () => addUser(db())));
    const user = (index: number) => users[index] as bigint;
    let excludedOverlaps = 0;
    await fc.assert(
      fc.asyncProperty(scenario, async (input) => {
        const length = input.messages.length;
        const chat = await addGroup(db(), length);
        const readUpTo = Math.min(input.readUpTo, length);
        const historyFromSeq = Math.min(input.historyFromSeq, length);
        // Viewer is user 0.
        await addMember(db(), chat, user(0), { readUpTo, historyFromSeq });
        await db().block.deleteMany({});
        const blocked = input.blocked.filter((index) => index !== 0);
        for (const index of new Set([...blocked, ...input.unblocked.filter((i) => i !== 0)])) {
          await db().block.create({
            data: {
              blockerId: user(0),
              blockedId: user(index),
              active: blocked.includes(index),
              updatedAt: now,
            },
          });
        }
        await db().message.createMany({
          data: input.messages.map((m, i) =>
            messageData(
              chat,
              i + 1,
              user(m.sender),
              m.deleted ? { state: 'deleted', text: null, deletedAt: now } : {},
            ),
          ),
        });
        const hidden = input.messages.flatMap((m, i) => (m.hidden ? [i + 1] : []));
        await db().hiddenMessage.createMany({
          data: hidden.map((seq) => ({ userId: user(0), chatId: chat, seq })),
        });
        excludedOverlaps += input.messages.filter(
          (m) => m.hidden && (m.deleted || m.sender === 0 || blocked.includes(m.sender)),
        ).length;

        const rows = await db().$queryRaw<{ n: bigint }[]>`
          SELECT unread_count(${chat}, ${user(0)}) AS n`;
        const expected = countUnread(
          input.messages.map((m, i) => ({
            seq: i + 1,
            senderId: m.sender,
            deleted: m.deleted,
          })),
          {
            userId: 0,
            readUpTo,
            historyFromSeq,
            blockedSenders: new Set(blocked),
            hiddenSeqs: new Set(hidden),
          },
        );
        expect(Number(rows[0]?.n)).toBe(expected);
      }),
      { numRuns: 150 },
    );
    expect(excludedOverlaps).toBeGreaterThan(20);
  });

  it('is zero for someone who is not a current member', async () => {
    const [chat, user] = [await addGroup(db(), 5), await addUser(db())];
    const rows = await db().$queryRaw<{ n: bigint }[]>`SELECT unread_count(${chat}, ${user}) AS n`;
    expect(Number(rows[0]?.n)).toBe(0);
  });
});
