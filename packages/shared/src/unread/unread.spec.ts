import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { advanceReadMarker, countUnread, type UnreadViewer } from './unread';

const viewer: UnreadViewer = {
  userId: 1,
  readUpTo: 2,
  historyFromSeq: 0,
  blockedSenders: new Set([3]),
  hiddenSeqs: new Set([6]),
};
const message = (seq: number, senderId = 2, deleted = false) => ({ seq, senderId, deleted });

describe('countUnread', () => {
  it('excludes read, own, deleted, blocked and hidden messages', () => {
    const messages = [
      message(1),
      message(2),
      message(3, 1),
      message(4, 2, true),
      message(5, 3),
      message(6),
      message(7),
    ];
    expect(countUnread(messages, viewer)).toBe(1);
  });

  it('ignores history before the join even if the marker is behind it', () => {
    expect(countUnread([message(3), message(4)], { ...viewer, historyFromSeq: 3 })).toBe(1);
  });
});

describe('advanceReadMarker', () => {
  it('is monotonic, bounded by the last seq and order independent', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -5, max: 120 })), fc.nat(100), (requests, lastSeq) => {
        const apply = (list: number[]) =>
          list.reduce((marker, next) => advanceReadMarker(marker, next, lastSeq), 0);
        const result = apply(requests);
        expect(result).toBe(Math.max(0, ...requests.map((r) => Math.min(r, lastSeq))));
        expect(apply([...requests].reverse())).toBe(result);
        expect(apply([...requests, ...requests])).toBe(result);
      }),
    );
  });
});
