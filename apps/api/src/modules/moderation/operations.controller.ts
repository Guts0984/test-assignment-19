import {
  jobListSchema,
  jobParamSchema,
  jobQuerySchema,
  loadSummarySchema,
} from '@messenger/shared/schemas/api/operations';
import { Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { ModeratorOnly } from '../../common/auth';
import { DEPS, type Deps } from '../core/deps';
import { loadSummary } from '../metrics/load-summary.repo';
import { failedJobs, retryJob } from './repo/jobs.repo';

class JobListDto extends createZodDto(jobListSchema) {}
class JobParamDto extends createZodDto(jobParamSchema) {}
class JobQueryDto extends createZodDto(jobQuerySchema) {}
class LoadSummaryDto extends createZodDto(loadSummarySchema) {}

@ApiTags('operations')
@ModeratorOnly()
@Controller('moderation')
export class OperationsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get('jobs')
  @ZodResponse({ status: 200, type: JobListDto })
  jobs(@Query() { before }: JobQueryDto) {
    return failedJobs(this.deps, before);
  }

  @Post('jobs/:jobId/retry')
  @HttpCode(204)
  async retry(@Param() { jobId }: JobParamDto): Promise<void> {
    await retryJob(this.deps, jobId);
  }

  @Get('load')
  @ZodResponse({ status: 200, type: LoadSummaryDto })
  load() {
    return loadSummary(this.deps);
  }
}
