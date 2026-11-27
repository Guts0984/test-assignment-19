import { Catch, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { mapError } from './error-mapping';
import { sendError } from './send-error';

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(error: unknown, host: ArgumentsHost): void {
    const result = mapError(error);
    if (result.unexpected) {
      // Name and stack only: messages of database errors can quote request values.
      const cause = error instanceof Error ? error : new Error('non-error thrown');
      const frames = cause.stack?.split('\n').filter((line) => line.startsWith('    at ')) ?? [];
      this.logger.error(`${cause.name} -> ${result.body.error.code}\n${frames.join('\n')}`);
    }
    sendError(host.switchToHttp().getResponse<Response>(), result);
  }
}
