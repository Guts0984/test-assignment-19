import { describe, expect, it } from 'vitest';
import { isTransient, retryTransient } from '../src/retry';
import { addUser, useTestDb } from './setup';

const { db } = useTestDb();
const pause = () => new Promise((done) => setTimeout(done, 100));

/** Two transactions that lock the same two rows in opposite order. */
const deadlock = (
  first: bigint,
  second: bigint,
  run: <T>(work: () => Promise<T>) => Promise<T>,
) => {
  const rename = (a: bigint, b: bigint) =>
    run(() =>
      db().$transaction(async (tx) => {
        await tx.user.updateMany({ where: { id: a }, data: { rev: { increment: 1 } } });
        await pause();
        await tx.user.updateMany({ where: { id: b }, data: { rev: { increment: 1 } } });
      }),
    );
  return Promise.allSettled([rename(first, second), rename(second, first)]);
};

describe('deadlocks', () => {
  it('are recognised as transient', async () => {
    const [a, b] = [await addUser(db()), await addUser(db())];
    const results = await deadlock(a, b, (work) => work());
    const failed = results.filter((result) => result.status === 'rejected');
    expect(failed).toHaveLength(1);
    expect(isTransient(failed[0]?.reason)).toBe(true);
  });

  it('succeed when retried', async () => {
    const [a, b] = [await addUser(db()), await addUser(db())];
    const results = await deadlock(a, b, (work) => retryTransient(work));
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
  });

  it('does not retry other failures', async () => {
    let calls = 0;
    const work = () => {
      calls += 1;
      return Promise.reject(new Error('boom'));
    };
    await expect(retryTransient(work)).rejects.toThrow('boom');
    expect(calls).toBe(1);
  });
});
