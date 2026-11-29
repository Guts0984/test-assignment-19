import { describe, expect, it } from 'vitest';
import { createRandom } from './random';
import { percentile } from './stats';
import { planChats } from './topology';

describe('load plan', () => {
  it.each([2, 7, 1000])('puts each of %i users into a group, all of the same size', (users) => {
    const chats = planChats(users, 6);
    const groups = chats.filter((c) => c.type === 'group');
    expect(new Set(groups.flatMap((g) => g.members)).size).toBe(users);
    for (const group of groups) {
      expect(new Set(group.members).size).toBe(Math.min(6, users));
      expect(Math.max(...group.members)).toBeLessThan(users);
    }
    expect(chats.filter((c) => c.type === 'direct')).toHaveLength(Math.floor(users / 2));
  });

  it('replays the same choices for the same seed', () => {
    const draw = (seed: number) => {
      const random = createRandom(seed);
      return Array.from({ length: 20 }, () => random.below(100));
    };
    expect(draw(3)).toEqual(draw(3));
    expect(draw(3)).not.toEqual(draw(4));
    expect(draw(3).every((n) => n >= 0 && n < 100)).toBe(true);
  });

  it('takes nearest-rank percentiles', () => {
    const samples = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect([percentile(samples, 50), percentile(samples, 99), percentile([], 99)]).toEqual([
      50, 99, 0,
    ]);
  });
});
