import { Module, type DynamicModule } from '@nestjs/common';
import type { Env } from './config/env.schema';
import { createDeps } from './infra/deps';
import { DEPS } from './infra/tokens';
import { ProcessorsService } from './jobs/processors.service';

@Module({})
export class WorkerModule {
  static register(env: Env): DynamicModule {
    return {
      module: WorkerModule,
      providers: [{ provide: DEPS, useFactory: () => createDeps(env) }, ProcessorsService],
    };
  }
}
