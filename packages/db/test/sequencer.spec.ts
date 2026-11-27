import { describe, expect, it } from 'vitest';
import { useTestDb } from './setup';

const { db } = useTestDb();

const sequence = async (): Promise<number> => {
  const rows = await db().$queryRaw<{ head: bigint }[]>`SELECT sequence_changes() AS head`;
  return Number(rows[0]?.head);
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('sequence_changes', () => {
  it('returns the head when there is nothing to number', async () => {
    expect(await sequence()).toBe(await sequence());
  });

  it('never exposes a position below one a reader has already passed', async () => {
    const writers = 12;
    const perWriter = 50;
    const seen: { id: number; pos: number }[] = [];
    let cursor = 0;
    const progress: { writing: boolean } = { writing: true };

    // The reader does not number anything itself, so it observes every in-between state.
    const read = async () => {
      const rows = await db().changeEvent.findMany({
        where: { pos: { gt: cursor } },
        orderBy: { pos: 'asc' },
      });
      for (const row of rows) seen.push({ id: Number(row.id), pos: Number(row.pos) });
      cursor = Math.max(cursor, ...rows.map((row) => Number(row.pos)));
    };
    const reader = (async () => {
      while (progress.writing) await read();
    })();
    const sequencers = Array.from({ length: 8 }, async () => {
      while (progress.writing) await sequence();
    });
    // Writers hold their transactions open for random times, so ids commit out of order.
    await Promise.all(
      Array.from({ length: writers }, async (_, writer) => {
        for (let n = 0; n < perWriter; n += 1) {
          await db().$transaction(async (tx) => {
            await tx.changeEvent.create({
              data: { chatId: writer + 1, kind: 'chat', createdAt: new Date(0) },
            });
            await pause((writer * 7 + n * 3) % 11);
          });
        }
      }),
    );
    progress.writing = false;
    await Promise.all([reader, ...sequencers]);
    await sequence();
    await read();

    const total = writers * perWriter;
    expect(new Set(seen.map((row) => row.id)).size).toBe(total);
    expect(seen).toHaveLength(total);
    expect(seen.map((row) => row.pos)).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    expect(await sequence()).toBe(total);
  });
});
