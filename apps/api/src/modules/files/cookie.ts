import type { Request, Response } from 'express';
import type { Env } from '../../config/env.schema';
import { fileCookie } from './domain/link';

const NAME = 'mf_files';

/** Sent only to the file routes; useless without a live session and a signed link. */
export const setFileCookie = (
  env: Env,
  response: Response,
  userId: number,
  sessionId: number,
): void => {
  response.cookie(NAME, fileCookie(env.FILE_LINK_SIGNING_SECRET, userId, sessionId), {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.COOKIE_SECURE,
    path: '/api/files',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
  });
};

export const readFileCookie = (request: Request): string => {
  const value = (request.cookies as Record<string, unknown>)[NAME];
  return typeof value === 'string' ? value : '';
};
