import { describe, expect, it } from 'vitest';
import { fileSize, memberCountText, shortTime } from './format';

const now = Date.parse('2026-06-15T12:00:00Z');

describe('message time', () => {
  it('shows the day within this year and adds the year for older ones', () => {
    expect(shortTime('2026-03-02T12:00:00Z', now)).toBe('2 Mar');
    expect(shortTime('2025-03-02T12:00:00Z', now)).toBe('2 Mar 2025');
  });

  it('shows only the clock time for the last hours', () => {
    expect(shortTime('2026-06-15T11:00:00Z', now)).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe('file size', () => {
  it('changes unit at each 1024', () => {
    expect([fileSize(1023), fileSize(1024), fileSize(1024 * 1024)]).toEqual([
      '1023 B',
      '1.0 KB',
      '1.0 MB',
    ]);
  });
});

describe('member count', () => {
  it('uses the singular for one', () => {
    expect([memberCountText(1), memberCountText(2)]).toEqual(['1 member', '2 members']);
  });
});
