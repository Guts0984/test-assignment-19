import {
  readersSchema,
  readResultSchema,
  readSchema,
} from '@messenger/shared/schemas/api/messages';
import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { CurrentAuth, type Auth } from '../../common/auth';
import { DEPS, type Deps } from '../core/deps';
import { ChatParamDto, MessageParamDto } from '../messages/dto/messages.dto';
import { markRead, readersOf } from './reads.flows';

class ReadDto extends createZodDto(readSchema) {}
class ReadResultDto extends createZodDto(readResultSchema) {}
class ReadersDto extends createZodDto(readersSchema) {}

@ApiTags('reads')
@Controller('chats/:chatId')
export class ReadsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Post('read')
  @HttpCode(200)
  @ZodResponse({ status: 200, type: ReadResultDto })
  read(@CurrentAuth() auth: Auth, @Param() { chatId }: ChatParamDto, @Body() { seq }: ReadDto) {
    return markRead(this.deps, auth.userId, chatId, seq);
  }

  @Get('messages/:seq/readers')
  @ZodResponse({ status: 200, type: ReadersDto })
  readers(@CurrentAuth() auth: Auth, @Param() { chatId, seq }: MessageParamDto) {
    return readersOf(this.deps, auth.userId, chatId, seq);
  }
}
