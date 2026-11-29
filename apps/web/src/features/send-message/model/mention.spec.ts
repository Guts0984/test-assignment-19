import { describe, expect, it } from 'vitest';
import { completeMention, stepped, suggestions, typedMention } from './mention';

describe('mention suggestions', () => {
  it('see a name being typed, not an address', () => {
    expect(typedMention('hi @bo')).toBe('bo');
    expect(typedMention('@')).toBe('');
    expect(typedMention('mail me@example')).toBeNull();
    expect(typedMention('@bob said')).toBeNull();
  });

  it('go round with the arrow keys', () => {
    expect([stepped(0, 1, 2), stepped(1, 1, 2), stepped(0, -1, 2), stepped(0, 1, 0)]).toEqual([
      1, 0, 1, 0,
    ]);
  });

  it('complete the name and offer matching members', () => {
    expect(completeMention('hi @bo', 'bob')).toBe('hi @bob ');
    expect(suggestions(['alice', 'bob', 'bobby'], 'bob')).toEqual(['bobby']);
  });
});
