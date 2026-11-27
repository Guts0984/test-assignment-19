import type { Db } from '@messenger/db/client';
import { healthSchema } from '@messenger/shared/schemas/api/users';
import { Controller, Get, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { apiError } from '../../common/api-error';
import { Public } from '../../common/auth';
import type { Env } from '../../config/env.schema';
import { DB, ENV } from '../../infra/tokens';

class HealthDto extends createZodDto(healthSchema) {}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Ready when this copy can reach the database. */
  @Public()
  @Get()
  @ZodResponse({ status: 200, type: HealthDto })
  async health() {
    await this.db.$queryRaw`SELECT 1`.catch(() => {
      throw apiError('SERVICE_UNAVAILABLE');
    });
    return { status: 'ok' as const, instance: this.env.API_INSTANCE_ID };
  }
}
