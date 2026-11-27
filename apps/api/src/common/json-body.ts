import { json, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { apiError } from './api-error';
import { mapError } from './error-mapping';
import { sendError } from './send-error';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const WITH_BODY = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const rejectPollution = (key: string, value: unknown): unknown => {
  if (FORBIDDEN_KEYS.has(key)) throw new SyntaxError('forbidden key');
  return value;
};

const hasBody = (request: Request): boolean =>
  request.headers['transfer-encoding'] !== undefined ||
  Number(request.headers['content-length'] ?? 0) > 0;

const codeOf = (error: unknown) => {
  const status = typeof error === 'object' && error && 'status' in error ? error.status : 400;
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  return status === 415 ? 'UNSUPPORTED_MEDIA_TYPE' : 'VALIDATION_FAILED';
};

/**
 * Accepts JSON bodies only, within the size limit. Paths in `rawPaths` read their own
 * body (file uploads).
 */
export const jsonBody = (limit: number, rawPaths: readonly string[]): RequestHandler => {
  const parse = json({ limit, strict: true, reviver: rejectPollution });
  return (request: Request, response: Response, next: NextFunction) => {
    if (!WITH_BODY.has(request.method) || !hasBody(request) || rawPaths.includes(request.path)) {
      next();
      return;
    }
    if (!request.is('application/json')) {
      sendError(response, mapError(apiError('UNSUPPORTED_MEDIA_TYPE')));
      return;
    }
    parse(request, response, (error?: unknown) => {
      if (error) sendError(response, mapError(apiError(codeOf(error))));
      else next();
    });
  };
};
