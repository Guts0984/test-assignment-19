import { Module } from '@nestjs/common';
import { ModerationController } from './moderation.controller';
import { OperationsController } from './operations.controller';
import { ReportsController } from './reports.controller';

@Module({ controllers: [ModerationController, ReportsController, OperationsController] })
export class ModerationModule {}
