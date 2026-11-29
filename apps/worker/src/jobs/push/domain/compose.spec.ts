import { describe, expect, it } from 'vitest';
import { composePush, dedupKey } from './compose';

const item = { sender: 'ann', text: 'hello', mention: false };

describe('push text', () => {
  it('quotes a single message and names the group', () => {
    expect(composePush([item], null)).toBe('ann: hello');
    expect(composePush([item], 'Team')).toBe('Team: ann: hello');
    expect(composePush([{ ...item, text: null }], null)).toBe('ann: sent a file');
    expect(composePush([{ ...item, mention: true }], null)).toBe('ann mentioned you: hello');
  });

  it('counts a group of messages and keeps a mention visible', () => {
    expect(composePush([item, item, item], null)).toBe('3 new messages');
    const mention = { ...item, sender: 'bob', mention: true };
    expect(composePush([item, mention], 'T')).toBe('T: 2 new messages (bob mentioned you)');
  });

  it('stays within the push size limit', () => {
    const long = { ...item, text: 'x'.repeat(5000) };
    expect(composePush([long], 'y'.repeat(100)).length).toBeLessThanOrEqual(500);
    expect(() => composePush([], null)).toThrow();
  });

  it('names a window uniquely', () => {
    expect(dedupKey(1n, 2n, new Date(3))).toBe('1:2:3');
  });
});
