import { Prisma } from '@messenger/db/client';
import { isTransient } from '@messenger/db/retry';
import type { ErrorCode } from '@messenger/shared/errors/codes';
import { ERRORS } from '@messenger/shared/errors/http';
import { errorSchema, type ErrorBody } from '@messenger/shared/schemas/error';
import { HttpException } from '@nestjs/common';
import { ZodValidationException } from 'nestjs-zod';
import { z } from 'zod';
import { errorBody } from './api-error';

export interface MappedError {
  readonly status: number;
  readonly body: ErrorBody;
  /** True when the cause is unexpected and worth logging. */
  readonly unexpected: boolean;
}

const mapped = (code: ErrorCode, extra: Partial<MappedError> = {}): MappedError => ({
  status: ERRORS[code][0],
  body: errorBody(code),
  unexpected: false,
  ...extra,
});

const fieldsOf = (error: z.ZodError): Record<string, string> =>
  Object.fromEntries(
    error.issues.map((issue) => {
      const unknown = issue.code === 'unrecognized_keys' ? issue.keys.join(', ') : null;
      const path = unknown ?? (issue.path.join('.') || '_');
      return [path, unknown ? 'unknown field' : issue.message];
    }),
  );

const validation = (error: unknown): MappedError => {
  const fields = error instanceof z.ZodError ? fieldsOf(error) : undefined;
  return mapped('VALIDATION_FAILED', {
    body: errorBody('VALIDATION_FAILED', fields ? { fields } : {}),
  });
};

/** Framework errors (unknown route, bad method) by status. */
const BY_STATUS: Readonly<Record<number, ErrorCode>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
  503: 'SERVICE_UNAVAILABLE',
};

/** Prisma codes that mean the database cannot serve the request right now. */
const UNAVAILABLE = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028', 'P2034']);

const fromDatabase = (error: Prisma.PrismaClientKnownRequestError): MappedError => {
  if (error.code === 'P2002') return mapped('CONFLICT');
  if (error.code === 'P2025') return mapped('NOT_FOUND');
  return UNAVAILABLE.has(error.code)
    ? mapped('SERVICE_UNAVAILABLE', { unexpected: true })
    : mapped('INTERNAL', { unexpected: true });
};

/** Maps anything thrown to the shared error shape. Details of causes never leave. */
export const mapError = (error: unknown): MappedError => {
  if (error instanceof ZodValidationException) return validation(error.getZodError());
  if (error instanceof HttpException) {
    const own = errorSchema.safeParse(error.getResponse());
    const status = error.getStatus();
    if (own.success) return { status, body: own.data, unexpected: false };
    const code = BY_STATUS[status];
    return code ? mapped(code) : mapped('INTERNAL', { unexpected: true });
  }
  // A client may simply repeat a request that lost a deadlock.
  if (isTransient(error)) return mapped('SERVICE_UNAVAILABLE', { unexpected: true });
  if (error instanceof Prisma.PrismaClientKnownRequestError) return fromDatabase(error);
  if (
    error instanceof Prisma.PrismaClientInitializationError ||
    error instanceof Prisma.PrismaClientRustPanicError
  ) {
    return mapped('SERVICE_UNAVAILABLE', { unexpected: true });
  }
  return mapped('INTERNAL', { unexpected: true });
};
