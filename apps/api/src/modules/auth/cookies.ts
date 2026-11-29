import type { CookieOptions, Request, Response } from 'express';
import { apiError } from '../../common/api-error';
import type { Env } from '../../config/env.schema';

const REFRESH_COOKIE = 'mf_refresh';

const options = (env: Env): CookieOptions => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: env.COOKIE_SECURE,
  path: '/api/auth',
});

export const setRefreshCookie = (env: Env, response: Response, token: string): void => {
  const maxAge = env.REFRESH_TOKEN_TTL_DAYS * 86_400_000;
  response.cookie(REFRESH_COOKIE, token, { ...options(env), maxAge });
};

export const clearRefreshCookie = (env: Env, response: Response): void => {
  response.clearCookie(REFRESH_COOKIE, options(env));
};

export const readRefreshCookie = (request: Request): string | undefined => {
  const cookies = request.cookies as Record<string, unknown>;
  const value = cookies[REFRESH_COOKIE];
  return typeof value === 'string' ? value : undefined;
};

export const allowedOrigins = (env: Env): readonly string[] =>
  env.CORS_ALLOWED_ORIGINS.split(',').map((origin) => origin.trim());

/** Cookie-authenticated routes refuse requests that a foreign page could have made. */
export const requireOwnOrigin = (env: Env, request: Request): void => {
  const { origin } = request.headers;
  if (origin !== undefined && !allowedOrigins(env).includes(origin)) throw apiError('FORBIDDEN');
};

const DEVICE_COOKIE = 'mf_device';
const DEVICE_COOKIE_AGE_MS = 365 * 86_400_000;

/** Marks this browser as one its owner has signed in on; worth nothing on its own. */
export const setDeviceCookie = (env: Env, response: Response, value: string): void => {
  response.cookie(DEVICE_COOKIE, value, { ...options(env), maxAge: DEVICE_COOKIE_AGE_MS });
};

export const readDeviceCookie = (request: Request): string | undefined => {
  const value = (request.cookies as Record<string, unknown>)[DEVICE_COOKIE];
  return typeof value === 'string' ? value : undefined;
};
