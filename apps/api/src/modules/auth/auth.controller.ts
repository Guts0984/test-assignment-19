import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ZodResponse } from 'nestjs-zod';
import { Public } from '../../common/auth';
import { IpLimit } from '../../common/ip-limit.guard';
import { requestIp } from '../../common/request-ip';
import type { Env } from '../../config/env.schema';
import { ENV } from '../../infra/tokens';
import {
  clearRefreshCookie,
  readRefreshCookie,
  requireOwnOrigin,
  setRefreshCookie,
} from './cookies';
import {
  AcceptedDto,
  ConfirmDto,
  LoginDto,
  RegisterDto,
  ResetConfirmDto,
  ResetRequestDto,
  SessionDto,
} from './dto/auth.dto';
import type { AuthDeps } from './flows/deps';
import { login } from './flows/login';
import { requestPasswordReset, resetPassword } from './flows/password';
import { logout, refresh } from './flows/refresh';
import { confirmRegistration, register } from './flows/register';

export const AUTH_DEPS = Symbol('AUTH_DEPS');

@ApiTags('auth')
@Public()
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AUTH_DEPS) private readonly deps: AuthDeps,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('register')
  @IpLimit('register')
  @ZodResponse({ status: 202, type: AcceptedDto })
  async register(@Body() body: RegisterDto, @Req() request: Request) {
    await register(this.deps, body, requestIp(this.env, request));
    return { status: 'check_email' as const };
  }

  @Post('confirm')
  @IpLimit('register')
  @HttpCode(204)
  async confirm(@Body() body: ConfirmDto): Promise<void> {
    await confirmRegistration(this.deps, body.token);
  }

  @Post('login')
  @IpLimit('login')
  @ZodResponse({ status: 200, type: SessionDto })
  async login(
    @Body() body: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const client = {
      ip: requestIp(this.env, request),
      userAgent: (request.headers['user-agent'] ?? 'unknown').slice(0, 300),
    };
    const result = await login(this.deps, body, client);
    setRefreshCookie(this.env, response, result.refreshToken);
    return result.session;
  }

  @Post('refresh')
  @ZodResponse({ status: 200, type: SessionDto })
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    requireOwnOrigin(this.env, request);
    const result = await refresh(this.deps, readRefreshCookie(request));
    setRefreshCookie(this.env, response, result.refreshToken);
    return result.session;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    requireOwnOrigin(this.env, request);
    await logout(this.deps, readRefreshCookie(request));
    clearRefreshCookie(this.env, response);
  }

  @Post('password-reset/request')
  @IpLimit('reset')
  @ZodResponse({ status: 202, type: AcceptedDto })
  async requestReset(@Body() body: ResetRequestDto) {
    await requestPasswordReset(this.deps, body.email);
    return { status: 'check_email' as const };
  }

  @Post('password-reset/confirm')
  @IpLimit('reset')
  @HttpCode(204)
  async confirmReset(@Body() body: ResetConfirmDto): Promise<void> {
    await resetPassword(this.deps, body);
  }
}
