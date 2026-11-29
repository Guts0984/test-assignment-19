import { emptySlot } from '@messenger/shared/sync/state';
import { describe, expect, it } from 'vitest';
import { sentStatus } from './status';

const me = 1;
const slot = (extra: object) => ({ ...emptySlot, ...extra });

describe('sender status', () => {
  it('is sent until another person`s device has it', () => {
    expect(sentStatus(slot({}), me, 5)).toBe('sent');
    const mine = slot({ delivery: { topSeq: 9, topUserId: me, secondSeq: 4 } });
    expect(sentStatus(mine, me, 5)).toBe('sent');
    expect(sentStatus(mine, me, 4)).toBe('delivered');
    const theirs = slot({ delivery: { topSeq: 5, topUserId: 2, secondSeq: 0 } });
    expect(sentStatus(theirs, me, 5)).toBe('delivered');
  });

  it('is read once someone else read past it, never because of my own marker', () => {
    expect(sentStatus(slot({ readers: { [me]: 9 } }), me, 5)).toBe('sent');
    expect(sentStatus(slot({ readers: { 2: 5 } }), me, 5)).toBe('read');
    expect(sentStatus(slot({ readers: { 2: 4 } }), me, 5)).toBe('sent');
  });
});
