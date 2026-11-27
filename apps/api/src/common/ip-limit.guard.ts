import { limitRule } from '@messenger/shared/limits/sliding-window';
import {
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Env } from '../config/env.schema';
import type { Limiter } from '../infra/limiter';
import { ENV, LIMITER } from '../infra/tokens';
import { requestIp } from './request-ip';
import { ipRule, type IpLimitName } from './ip-rules';

const IP_LIMIT = 'ipLimit';

/** Adds the optional per-IP limit to a route. */
export const IpLimit = (name: IpLimitName) => SetMetadata(IP_LIMIT, name);

@Injectable()
export class IpLimitGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: Env,
    @Inject(LIMITER) private readonly limiter: Limiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const name = this.reflector.get<IpLimitName | undefined>(IP_LIMIT, context.getHandler());
    if (!name || !this.env.IP_LIMITS_ENABLED) return true;
    const { max, windowSeconds, onFailure } = ipRule(this.env, name);
    const ip = requestIp(this.env, context.switchToHttp().getRequest<Request>());
    await this.limiter.take({
      key: `ip:${name}:${ip}`,
      rule: limitRule(max, windowSeconds),
      onFailure,
    });
    return true;
  }
}
