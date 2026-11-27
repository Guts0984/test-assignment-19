/** A small seeded generator (mulberry32). The same seed gives the same data. */
export interface Rng {
  /** [0, 1) */
  readonly next: () => number;
  /** Integer in [0, bound). */
  readonly below: (bound: number) => number;
  readonly chance: (probability: number) => boolean;
  readonly pick: <T>(items: readonly T[]) => T;
}

/** Mixes numbers into one 32-bit seed, so each chat has an independent stream. */
export const mixSeed = (...parts: readonly number[]): number =>
  parts.reduce((hash, part) => Math.imul(hash ^ (part >>> 0), 0x9e3779b1) >>> 0, 0x811c9dc5);

export const createRng = (seed: number): Rng => {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (bound: number): number => Math.floor(next() * bound);
  return {
    next,
    below,
    chance: (probability) => next() < probability,
    pick: <T>(items: readonly T[]): T => {
      const item = items[below(items.length)];
      if (item === undefined) throw new Error('pick from an empty list');
      return item;
    },
  };
};
