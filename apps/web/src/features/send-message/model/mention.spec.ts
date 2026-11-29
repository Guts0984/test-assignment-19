import { describe, expect, it } from 'vitest';
import { completeMention, suggestions, typedMention } from './mention';

describe('mention suggestions', () => {
  it('see a name being typed, not an address', () => {
    expect(typedMention('hi @bo')).toBe('bo');
    expect(typedMention('@')).toBe('');
    expect(typedMention('mail me@example')).toBeNull();
    expect(typedMention('@bob said')).toBeNull();
  });

  it('complete the name and offer matching members', () => {
    expect(completeMention('hi @bo', 'bob')).toBe('hi @bob ');
    expect(suggestions(['alice', 'bob', 'bobby'], 'bob')).toEqual(['bobby']);
  });
});
