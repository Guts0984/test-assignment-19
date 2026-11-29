import type { Db } from '@messenger/db/client';
import { healthSchema } from '@messenger/shared/schemas/api/users';
import { Controller, Get, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { apiError } from '../../common/api-error';
import { Public } from '../../common/auth';
import type { Env } from '../../config/env.schema';
import { DB, ENV, REDIS } from '../../infra/tokens';
import type { Redis } from 'ioredis';

class HealthDto extends createZodDto(healthSchema) {}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Ready when this copy can reach the database. */
  @Public()
  @Get()
  @ZodResponse({ status: 200, type: HealthDto })
  async health() {
    await this.db.$queryRaw`SELECT 1`.catch(() => {
      throw apiError('SERVICE_UNAVAILABLE');
    });
    const redis = this.redis.status === 'ready' ? ('up' as const) : ('down' as const);
    return { status: 'ok' as const, instance: this.env.API_INSTANCE_ID, redis };
  }
}
