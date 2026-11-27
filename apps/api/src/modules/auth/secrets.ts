import { createHash, randomBytes } from 'node:crypto';

export const newToken = (): string => randomBytes(32).toString('base64url');

/** Random tokens are stored hashed. */
export const digest = (value: string): Buffer<ArrayBuffer> =>
  Buffer.from(createHash('sha256').update(value).digest());
