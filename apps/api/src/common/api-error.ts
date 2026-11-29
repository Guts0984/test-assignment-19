import type { ErrorCode } from '@messenger/shared/errors/codes';
import { ERRORS } from '@messenger/shared/errors/http';
import type { Result } from '@messenger/shared/result/result';
import type { ErrorBody } from '@messenger/shared/schemas/error';
import { HttpException } from '@nestjs/common';

export interface ErrorDetails {
  readonly fields?: Readonly<Record<string, string>>;
  readonly retryAfterSeconds?: number;
}

export const errorBody = (code: ErrorCode, details: ErrorDetails = {}): ErrorBody => ({
  error: {
    code,
    message: ERRORS[code][1],
    ...(details.fields ? { fields: { ...details.fields } } : {}),
    ...(details.retryAfterSeconds ? { retryAfterSeconds: details.retryAfterSeconds } : {}),
  },
});

/** The only exception the application throws on purpose. */
export const apiError = (code: ErrorCode, details: ErrorDetails = {}): HttpException =>
  new HttpException(errorBody(code, details), ERRORS[code][0]);

/** Whether a caught value is this application error. */
export const isApiError = (error: unknown, code: ErrorCode): boolean =>
  error instanceof HttpException &&
  (error.getResponse() as Partial<ErrorBody>).error?.code === code;

/** Turns a failed domain result into the matching error. */
export const unwrap = <T>(result: Result<T, ErrorCode>): T => {
  if (!result.ok) throw apiError(result.error);
  return result.value;
};
