export type RefreshDecision = 'issue' | 'reuse' | 'invalid';

export interface RefreshState {
  readonly sessionRevoked: boolean;
  readonly expiresAt: Date;
  /** A token given in exchange for this one was used: that answer had arrived. */
  readonly successorUsed: boolean;
  /** Another token given for the same predecessor was used. */
  readonly siblingUsed: boolean;
}

/**
 * Rotation with reuse detection. Until a successor is used nobody can know whether the
 * answer carrying it arrived, so the same token is exchanged again, however late: the
 * client may have been offline. Two parties holding tokens of one chain show themselves
 * as soon as both use theirs, and the session ends.
 */
export const decideRefresh = (token: RefreshState, now: Date): RefreshDecision => {
  if (token.sessionRevoked || now.getTime() >= token.expiresAt.getTime()) return 'invalid';
  return token.successorUsed || token.siblingUsed ? 'reuse' : 'issue';
};
