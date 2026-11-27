import { describe, expect, it } from 'vitest';
import { decideRefresh, type RefreshState } from './refresh';

const usedAt = new Date('2026-01-01T00:00:00Z');
const at = (ms: number) => new Date(usedAt.getTime() + ms);
const used: RefreshState = {
  sessionRevoked: false,
  expiresAt: at(100_000),
  usedAt,
  successorUnused: true,
};
const decide = (state: Partial<RefreshState>, ms: number) =>
  decideRefresh({ ...used, ...state }, at(ms), 10_000);

describe('decideRefresh', () => {
  it('rotates an unused token', () => {
    expect(decide({ usedAt: null }, 0)).toBe('rotate');
  });

  it.each([
    [0, 'reissue'],
    [9_999, 'reissue'],
    [10_000, 'reuse'],
    [11_000, 'reuse'],
  ])('a repeat %d ms after use: %s', (ms, expected) => {
    expect(decide({}, ms)).toBe(expected);
  });

  it('treats a repeat as theft once the successor was used', () => {
    expect(decide({ successorUnused: false }, 1)).toBe('reuse');
  });

  it('rejects expired tokens and revoked sessions before anything else', () => {
    expect(decide({ usedAt: null }, 100_000)).toBe('invalid');
    expect(decide({ usedAt: null, sessionRevoked: true }, 0)).toBe('invalid');
  });
});
