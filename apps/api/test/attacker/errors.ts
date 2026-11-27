import { errorSchema } from '@messenger/shared/schemas/error';
import { expect } from 'vitest';
import type { Reply } from './client';

/** Asserts status, code and the shared error shape, with nothing internal leaking. */
export const expectError = (reply: Reply, status: number, code?: string): void => {
  expect(reply.status, reply.text).toBe(status);
  const parsed = errorSchema.strict().safeParse(reply.body);
  expect(parsed.success, reply.text).toBe(true);
  if (code) expect(parsed.data?.error.code, reply.text).toBe(code);
  expect(reply.text).not.toMatch(/prisma|stack|SELECT |at \/|node_modules|Internal server error/i);
};

export const codeOf = (reply: Reply): string =>
  errorSchema.safeParse(reply.body).data?.error.code ?? `status ${reply.status}`;
