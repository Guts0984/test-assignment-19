/** Told about revoked sessions, so that their live connections can be closed. */
export interface SessionEvents {
  readonly revoked: (sessionIds: readonly bigint[]) => Promise<void>;
}
