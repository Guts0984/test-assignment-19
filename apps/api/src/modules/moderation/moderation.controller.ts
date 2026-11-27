import type { Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import { Controller, Delete, Get, HttpCode, Inject, Param, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { ModeratorOnly } from '../../common/auth';
import type { SessionEvents } from '../../infra/session-events';
import { CLOCK, DB, SESSION_EVENTS } from '../../infra/tokens';
import {
  ModeratedUserListDto,
  ModeratedUserParamDto,
  ModeratedUserSearchDto,
} from './dto/moderation.dto';
import { banUser, findUsers, unbanUser } from './repo/bans.repo';

@ApiTags('moderation')
@ModeratorOnly()
@Controller('moderation')
export class ModerationController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SESSION_EVENTS) private readonly sessions: SessionEvents,
  ) {}

  @Get('users')
  @ZodResponse({ status: 200, type: ModeratedUserListDto })
  async users(@Query() { query }: ModeratedUserSearchDto) {
    return { users: await findUsers(this.db, query) };
  }

  @Put('users/:userId/ban')
  @HttpCode(204)
  async ban(@Param() { userId }: ModeratedUserParamDto): Promise<void> {
    const ended = await banUser(this.db, BigInt(userId), await this.clock.now());
    await this.sessions.revoked(ended);
  }

  @Delete('users/:userId/ban')
  @HttpCode(204)
  async unban(@Param() { userId }: ModeratedUserParamDto): Promise<void> {
    await unbanUser(this.db, BigInt(userId));
  }
}
