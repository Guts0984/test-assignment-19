import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { CurrentAuth, type Auth } from '../../common/auth';
import { DEPS, type Deps } from '../core/deps';
import { react } from '../reactions/react';
import {
  ChatParamDto,
  DeleteQueryDto,
  EditMessageDto,
  HistoryDto,
  HistoryQueryDto,
  MessageParamDto,
  ReactionDto,
  SendMessageDto,
  SentDto,
} from './dto/messages.dto';
import { editMessage } from './flows/edit';
import { deleteForEveryone, deleteForMe } from './flows/remove';
import { sendMessage } from './flows/send';
import { readHistory } from './repo/history';

@ApiTags('messages')
@Controller('chats/:chatId/messages')
export class MessagesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  @ZodResponse({ status: 200, type: HistoryDto })
  history(
    @CurrentAuth() auth: Auth,
    @Param() { chatId }: ChatParamDto,
    @Query() query: HistoryQueryDto,
  ) {
    return readHistory(this.deps, auth.userId, chatId, query);
  }

  @Post()
  @HttpCode(200)
  @ZodResponse({ status: 200, type: SentDto })
  async send(
    @CurrentAuth() auth: Auth,
    @Param() { chatId }: ChatParamDto,
    @Body() body: SendMessageDto,
  ) {
    return { message: await sendMessage(this.deps, auth.userId, chatId, body) };
  }

  @Patch(':seq')
  @ZodResponse({ status: 200, type: SentDto })
  async edit(
    @CurrentAuth() auth: Auth,
    @Param() { chatId, seq }: MessageParamDto,
    @Body() body: EditMessageDto,
  ) {
    const edit = { chatId, seq, text: body.text, version: body.version };
    return { message: await editMessage(this.deps, auth.userId, edit) };
  }

  @Delete(':seq')
  @HttpCode(204)
  async remove(
    @CurrentAuth() auth: Auth,
    @Param() { chatId, seq }: MessageParamDto,
    @Query() { scope }: DeleteQueryDto,
  ): Promise<void> {
    const run = scope === 'everyone' ? deleteForEveryone : deleteForMe;
    await run(this.deps, auth.userId, chatId, seq);
  }

  @Put(':seq/reaction')
  @ZodResponse({ status: 200, type: SentDto })
  async react(
    @CurrentAuth() auth: Auth,
    @Param() { chatId, seq }: MessageParamDto,
    @Body() { emoji }: ReactionDto,
  ) {
    return { message: await react(this.deps, auth.userId, chatId, seq, emoji) };
  }

  @Delete(':seq/reaction')
  @ZodResponse({ status: 200, type: SentDto })
  async unreact(@CurrentAuth() auth: Auth, @Param() { chatId, seq }: MessageParamDto) {
    return { message: await react(this.deps, auth.userId, chatId, seq, null) };
  }
}
