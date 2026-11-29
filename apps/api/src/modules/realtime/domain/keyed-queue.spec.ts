import { describe, expect, it } from 'vitest';
import { createKeyedQueue } from './keyed-queue';

const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('keyed queue', () => {
  it('keeps one key in order and lets others pass', async () => {
    const queue = createKeyedQueue();
    const done: string[] = [];
    const task = (name: string, ms: number) => async () => {
      await later(ms);
      done.push(name);
    };
    await Promise.all([
      queue('a', task('a1', 30)),
      queue('a', task('a2', 1)),
      queue('b', task('b1', 5)),
    ]);
    expect(done).toEqual(['b1', 'a1', 'a2']);
  });

  it('continues after a failed task and reports the failure to its caller', async () => {
    const queue = createKeyedQueue();
    const failed = queue('a', () => Promise.reject(new Error('boom')));
    const next = queue('a', () => Promise.resolve(2));
    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe(2);
  });
});
