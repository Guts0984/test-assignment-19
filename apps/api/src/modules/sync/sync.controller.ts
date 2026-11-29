import { bootstrapSchema, syncQuerySchema } from '@messenger/shared/schemas/api/messages';
import { syncPageSchema } from '@messenger/shared/schemas/changes';
import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { CurrentAuth, type Auth } from '../../common/auth';
import { DEPS, type Deps } from '../core/deps';
import { bootstrap, pull } from './flows/pull';

class SyncQueryDto extends createZodDto(syncQuerySchema) {}
class BootstrapDto extends createZodDto(bootstrapSchema) {}
class SyncPageDto extends createZodDto(syncPageSchema) {}

@ApiTags('sync')
@Controller('sync')
export class SyncController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  @ZodResponse({ status: 200, type: SyncPageDto })
  pull(@CurrentAuth() auth: Auth, @Query() { cursor }: SyncQueryDto) {
    return pull(this.deps, auth, cursor);
  }

  @Get('bootstrap')
  @ZodResponse({ status: 200, type: BootstrapDto })
  bootstrap(@CurrentAuth() auth: Auth) {
    return bootstrap(this.deps, auth);
  }
}
