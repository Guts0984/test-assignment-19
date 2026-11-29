import type { History } from '@messenger/shared/schemas/api/messages';
import { describe, expect, it } from 'vitest';
import { anchoredScroll, firstParam, nearEnd, newerParam, olderParam } from './pages';

const page = (seqs: number[], before: boolean, after: boolean) =>
  ({
    messages: seqs.map((seq) => ({ seq })),
    hasMoreBefore: before,
    hasMoreAfter: after,
    myReactions: [],
  }) as unknown as History;

describe('feed paging', () => {
  it('starts at the newest message or around the one in the URL', () => {
    expect(firstParam(undefined)).toEqual({});
    expect(firstParam(40)).toEqual({ around: 40 });
  });

  it('continues from the edges while there is more', () => {
    expect(olderParam(page([5, 6], true, false))).toEqual({ before: 5 });
    expect(olderParam(page([1, 2], false, false))).toBeUndefined();
    expect(newerParam(page([5, 6], false, true))).toEqual({ after: 6 });
    expect(newerParam(page([], true, true))).toBeUndefined();
  });

  it('keeps the anchored row in place and knows the bottom', () => {
    expect(anchoredScroll({ seq: 1, offset: 30 }, 530)).toBe(500);
    expect(anchoredScroll({ seq: 1, offset: 30 }, 10)).toBe(0);
    expect(nearEnd(900, 100, 1000)).toBe(true);
    expect(nearEnd(500, 100, 1000)).toBe(false);
  });
});
