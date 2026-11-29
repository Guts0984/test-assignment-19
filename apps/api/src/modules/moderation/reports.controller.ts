import {
  createReportSchema,
  reportListSchema,
  reportParamSchema,
  reportQuerySchema,
} from '@messenger/shared/schemas/api/files';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { CurrentAuth, ModeratorOnly, type Auth } from '../../common/auth';
import { DEPS, type Deps } from '../core/deps';
import { createReport, listReports, resolveReport } from './repo/reports.repo';

class CreateReportDto extends createZodDto(createReportSchema) {}
class ReportListDto extends createZodDto(reportListSchema) {}
class ReportParamDto extends createZodDto(reportParamSchema) {}
class ReportQueryDto extends createZodDto(reportQuerySchema) {}

@ApiTags('reports')
@Controller()
export class ReportsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Post('reports')
  @HttpCode(204)
  async create(@CurrentAuth() auth: Auth, @Body() body: CreateReportDto): Promise<void> {
    await createReport(this.deps, auth.userId, body);
  }

  @ModeratorOnly()
  @Get('moderation/reports')
  @ZodResponse({ status: 200, type: ReportListDto })
  list(@Query() { status }: ReportQueryDto) {
    return listReports(this.deps, status);
  }

  @ModeratorOnly()
  @Post('moderation/reports/:reportId/resolve')
  @HttpCode(204)
  async resolve(@CurrentAuth() auth: Auth, @Param() { reportId }: ReportParamDto): Promise<void> {
    await resolveReport(this.deps, auth.userId, reportId);
  }
}
