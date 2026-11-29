/**
 * Presence in Redis, shared by api and worker. All of it is disposable: each api copy
 * rewrites the entries of its live connections on every heartbeat.
 */
export const instanceKey = (instance: string): string => `presence:instance:${instance}`;
export const userKey = (userId: number): string => `presence:user:${userId}`;
export const sessionKey = (sessionId: number): string => `presence:session:${sessionId}`;

/** Hash field of one connection. */
export const connectionField = (instance: string, socketId: string): string =>
  `${instance}|${socketId}`;

export const instanceOf = (field: string): string => field.slice(0, field.indexOf('|'));

/** A connection counts only while the api copy holding it is alive. */
export const isOnline = (fields: readonly string[], alive: ReadonlySet<string>): boolean =>
  fields.some((field) => alive.has(instanceOf(field)));

/**
 * Written by whichever copy first finds it missing, with the time of writing. A young
 * or absent value means Redis lost its data and presence is still being rebuilt.
 */
export const EPOCH_KEY = 'presence:epoch';
export const epochValue = (writtenAtMs: number, nonce: string): string => `${writtenAtMs}:${nonce}`;
export const epochAgeMs = (value: string | null, nowMs: number): number =>
  value === null ? 0 : nowMs - Number(value.split(':')[0]);
