export type RefreshDecision = 'rotate' | 'reissue' | 'reuse' | 'invalid';

export interface RefreshState {
  readonly sessionRevoked: boolean;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
  /** The token issued in exchange for this one exists and was never used. */
  readonly successorUnused: boolean;
}

/**
 * Rotation with reuse detection. A used token is honoured once more only within the
 * grace period and only while its successor is untouched: the client lost the
 * response. Any other repeat means the token leaked.
 */
export const decideRefresh = (token: RefreshState, now: Date, graceMs: number): RefreshDecision => {
  if (token.sessionRevoked || now.getTime() >= token.expiresAt.getTime()) return 'invalid';
  if (token.usedAt === null) return 'rotate';
  const withinGrace = now.getTime() - token.usedAt.getTime() < graceMs;
  return withinGrace && token.successorUnused ? 'reissue' : 'reuse';
};
