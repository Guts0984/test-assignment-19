import type { Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import { isIssuedPushToken } from '@messenger/shared/push/token';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { apiError } from '../../common/api-error';
import { CurrentAuth, type Auth } from '../../common/auth';
import type { Env } from '../../config/env.schema';
import type { SessionEvents } from '../../infra/session-events';
import { CLOCK, DB, ENV, SESSION_EVENTS } from '../../infra/tokens';
import { revokeSessions } from '../auth/repo/sessions.repo';
import { DeviceListDto, DeviceParamDto, PushTokenDto } from './dto/devices.dto';
import { listDevices, setPushToken } from './repo/devices.repo';

@ApiTags('devices')
@Controller('devices')
export class DevicesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
    @Inject(SESSION_EVENTS) private readonly sessions: SessionEvents,
  ) {}

  @Get()
  @ZodResponse({ status: 200, type: DeviceListDto })
  async list(@CurrentAuth() auth: Auth) {
    return { devices: await listDevices(this.db, auth.userId, auth.sessionId) };
  }

  @Put('current/push-token')
  @HttpCode(204)
  async registerPushToken(@CurrentAuth() auth: Auth, @Body() body: PushTokenDto): Promise<void> {
    if (!isIssuedPushToken(this.env.PUSH_TOKEN_SECRET, body.token)) {
      throw apiError('PUSH_TOKEN_INVALID');
    }
    await setPushToken(this.db, auth.sessionId, body.token);
  }

  @Delete(':deviceId')
  @HttpCode(204)
  async end(@CurrentAuth() auth: Auth, @Param() { deviceId }: DeviceParamDto): Promise<void> {
    const where = { id: BigInt(deviceId), userId: auth.userId };
    const ended = await revokeSessions(this.db, where, await this.clock.now());
    // Ending an already ended device of one's own is a no-op; others' do not exist.
    if (ended.length === 0 && !(await this.db.session.findFirst({ where }))) {
      throw apiError('NOT_FOUND');
    }
    await this.sessions.revoked(ended);
  }
}
