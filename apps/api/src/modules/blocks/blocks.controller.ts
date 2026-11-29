import type { Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import { Controller, Delete, Get, HttpCode, Inject, Param, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { apiError } from '../../common/api-error';
import { CurrentAuth, type Auth } from '../../common/auth';
import type { Publisher } from '../../infra/publisher';
import { CLOCK, DB, PUBLISHER } from '../../infra/tokens';
import { BlockListDto, BlockParamDto } from './dto/blocks.dto';
import { listBlocked, setBlocked } from './repo/blocks.repo';

@ApiTags('blocks')
@Controller('blocks')
export class BlocksController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PUBLISHER) private readonly publisher: Publisher,
  ) {}

  @Get()
  @ZodResponse({ status: 200, type: BlockListDto })
  async list(@CurrentAuth() auth: Auth) {
    return { blocked: await listBlocked(this.db, auth.userId) };
  }

  @Put(':userId')
  @HttpCode(204)
  async block(@CurrentAuth() auth: Auth, @Param() { userId }: BlockParamDto): Promise<void> {
    await this.change(auth, BigInt(userId), true);
  }

  @Delete(':userId')
  @HttpCode(204)
  async unblock(@CurrentAuth() auth: Auth, @Param() { userId }: BlockParamDto): Promise<void> {
    await this.change(auth, BigInt(userId), false);
  }

  private async change(auth: Auth, target: bigint, blocked: boolean): Promise<void> {
    if (target === auth.userId) {
      throw apiError('VALIDATION_FAILED', { fields: { userId: 'you cannot block yourself' } });
    }
    if (!(await this.db.user.findUnique({ where: { id: target }, select: { id: true } }))) {
      throw apiError('NOT_FOUND');
    }
    await setBlocked(this.db, auth.userId, target, blocked, await this.clock.now());
    this.publisher.hintUser(Number(auth.userId));
  }
}
