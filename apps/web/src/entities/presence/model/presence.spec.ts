import { describe, expect, it } from 'vitest';
import { addTypist, typingText, watchedIds } from './presence';

const event = (userId: number) => ({
  chatId: 1,
  userId,
  username: `u${userId}`,
  expiresInMs: 100,
});

describe('typing', () => {
  it('lists each typist once and forgets them when they expire', () => {
    const one = addTypist({}, event(1), 0);
    const two = addTypist(addTypist(one, event(1), 10), event(2), 20);
    expect(typingText(two[1] ?? [], 30)).toBe('u1 and u2 are typing…');
    expect(typingText(two[1] ?? [], 115)).toBe('u2 is typing…');
    expect(typingText(two[1] ?? [], 120)).toBe('');
    expect(typingText(addTypist(two, event(3), 30)[1] ?? [], 40)).toContain('Several');
  });
});

describe('watching presence', () => {
  it('joins what every part of the screen shows', () => {
    expect(watchedIds([[1, 2], [3], [2]], 10)).toEqual([2, 3, 1]);
  });

  it('keeps the latest part when the limit cuts the list', () => {
    expect(watchedIds([[1, 2, 3], [9]], 2)).toEqual([9, 1]);
  });
});
