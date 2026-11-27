import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AUTHENTICATOR, type Authenticator } from '../modules/auth/authenticator';
import { apiError } from './api-error';
import { IS_MODERATOR_ONLY, IS_PUBLIC, type AuthedRequest } from './auth';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AUTHENTICATOR) private readonly authenticate: Authenticator,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const bearer = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
    request.auth = await this.authenticate(bearer);
    const restricted = this.reflector.getAllAndOverride<boolean>(IS_MODERATOR_ONLY, targets);
    if (restricted && !request.auth.isModerator) throw apiError('FORBIDDEN');
    return true;
  }
}
