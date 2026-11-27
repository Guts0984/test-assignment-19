import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { apiError } from './api-error';

/** Who is calling, established by the auth guard from the database. */
export interface Auth {
  readonly userId: bigint;
  readonly sessionId: bigint;
  readonly isModerator: boolean;
}

export type AuthedRequest = Request & { auth?: Auth };

export const IS_PUBLIC = 'isPublic';
export const IS_MODERATOR_ONLY = 'isModeratorOnly';

/** Opts a route out of authentication. Everything else requires a valid session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const ModeratorOnly = () => SetMetadata(IS_MODERATOR_ONLY, true);

export const CurrentAuth = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { auth } = context.switchToHttp().getRequest<AuthedRequest>();
  if (!auth) throw apiError('UNAUTHENTICATED');
  return auth;
});
