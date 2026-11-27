import { describe, expect, it } from 'vitest';
import { createTestClock } from './clock';

const wall = () => new Date('2026-05-05T05:05:05Z');

describe('test clock', () => {
  it('shifts the wall clock', async () => {
    const clock = createTestClock(() => Promise.resolve({ frozenAt: null, offsetMs: 1000 }), wall);
    expect(await clock.now()).toEqual(new Date('2026-05-05T05:05:06Z'));
  });

  it('freezes at an exact instant and follows later changes', async () => {
    let offsetMs = 0;
    const frozenAt = new Date('2030-01-01T00:00:00Z');
    const clock = createTestClock(() => Promise.resolve({ frozenAt, offsetMs }), wall);
    expect(await clock.now()).toEqual(frozenAt);
    offsetMs = -1;
    expect(await clock.now()).toEqual(new Date('2029-12-31T23:59:59.999Z'));
  });
});
