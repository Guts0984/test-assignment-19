import type { Response } from 'express';
import type { MappedError } from './error-mapping';

export const sendError = (response: Response, { status, body }: MappedError): void => {
  const retryAfter = body.error.retryAfterSeconds;
  if (retryAfter) response.setHeader('Retry-After', String(retryAfter));
  response.status(status).json(body);
};
