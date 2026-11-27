/**
 * The sliding-window rule of every limiter: at most `max` distinct members within the
 * last `windowMs`. A member already counted is allowed again, so resends cost nothing.
 */
export interface LimitRule {
  readonly max: number;
  readonly windowMs: number;
}

export const limitRule = (max: number, windowSeconds: number): LimitRule => ({
  max,
  windowMs: windowSeconds * 1000,
});
