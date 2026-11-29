export interface ChaosSettings {
  readonly enabled: boolean;
  /** Every Nth request fails: alternately with a 500 and with silence. */
  readonly failEvery: number;
  readonly invalidRate: number;
  readonly delayRate: number;
  readonly delayMs: number;
}

export type Fate =
  | { readonly kind: 'deliver'; readonly delayMs: number }
  | { readonly kind: 'error' }
  /** The push is accepted, but the answer never arrives: the sender must retry safely. */
  | { readonly kind: 'silence' }
  | { readonly kind: 'invalidate' };

/** What happens to the `n`th push request. `random` is a number in [0, 1). */
export const fateOf = (settings: ChaosSettings, n: number, random: () => number): Fate => {
  if (!settings.enabled) return { kind: 'deliver', delayMs: 0 };
  if (n % settings.failEvery === 0) {
    return { kind: (n / settings.failEvery) % 2 === 1 ? 'error' : 'silence' };
  }
  if (random() < settings.invalidRate) return { kind: 'invalidate' };
  return { kind: 'deliver', delayMs: random() < settings.delayRate ? settings.delayMs : 0 };
};
