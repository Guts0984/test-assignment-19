import { describe, expect, it } from 'vitest';
import { decideRefresh, type RefreshState } from './refresh';

const issuedAt = new Date('2026-01-01T00:00:00Z');
const at = (ms: number) => new Date(issuedAt.getTime() + ms);
const fresh: RefreshState = {
  sessionRevoked: false,
  expiresAt: at(100_000),
  successorUsed: false,
  siblingUsed: false,
};
const decide = (state: Partial<RefreshState>, ms: number) =>
  decideRefresh({ ...fresh, ...state }, at(ms));

describe('decideRefresh', () => {
  it.each([0, 11_000, 99_999])(
    'exchanges a token whose successor is untouched after %d ms',
    (ms) => {
      expect(decide({}, ms)).toBe('issue');
    },
  );

  it('treats a repeat as theft once a successor or a sibling was used', () => {
    expect(decide({ successorUsed: true }, 1)).toBe('reuse');
    expect(decide({ siblingUsed: true }, 1)).toBe('reuse');
  });

  it('rejects expired tokens and revoked sessions before anything else', () => {
    expect(decide({}, 100_000)).toBe('invalid');
    expect(decide({ sessionRevoked: true, siblingUsed: true }, 0)).toBe('invalid');
  });
});
