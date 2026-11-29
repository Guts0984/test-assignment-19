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
import { apiError } from '../../common/api-error';
import { CurrentAuth, type Auth } from '../../common/auth';
import { DEPS, type Deps } from '../core/deps';
import { ChatParamDto } from '../messages/dto/messages.dto';
import {
  ChatListDto,
  ChatListQueryDto,
  ChatViewDto,
  CreateDirectDto,
  CreateGroupDto,
  MuteDto,
  PinParamDto,
  UpdateChatDto,
} from './chats.dto';
import { createGroup, openDirectChat } from './flows/create';
import { setMute } from './flows/mute';
import { setPinned } from './flows/pins';
import { updateChat } from './flows/update';
import { chatViews, listChats } from './repo/views';

@ApiTags('chats')
@Controller('chats')
export class ChatsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  @ZodResponse({ status: 200, type: ChatListDto })
  list(@CurrentAuth() auth: Auth, @Query() query: ChatListQueryDto) {
    return listChats(this.deps.db, auth.userId, query);
  }

  @Post('direct')
  @HttpCode(200)
  @ZodResponse({ status: 200, type: ChatViewDto })
  async direct(@CurrentAuth() auth: Auth, @Body() { userId }: CreateDirectDto) {
    return this.view(auth, await openDirectChat(this.deps, auth.userId, userId));
  }

  @Post('groups')
  @HttpCode(200)
  @ZodResponse({ status: 200, type: ChatViewDto })
  async group(@CurrentAuth() auth: Auth, @Body() body: CreateGroupDto) {
    return this.view(auth, await createGroup(this.deps, auth.userId, body));
  }

  @Get(':chatId')
  @ZodResponse({ status: 200, type: ChatViewDto })
  get(@CurrentAuth() auth: Auth, @Param() { chatId }: ChatParamDto) {
    return this.view(auth, chatId);
  }

  @Patch(':chatId')
  @ZodResponse({ status: 200, type: ChatViewDto })
  async update(
    @CurrentAuth() auth: Auth,
    @Param() { chatId }: ChatParamDto,
    @Body() body: UpdateChatDto,
  ) {
    await updateChat(this.deps, auth.userId, chatId, body);
    return this.view(auth, chatId);
  }

  @Put(':chatId/mute')
  @HttpCode(204)
  async mute(
    @CurrentAuth() auth: Auth,
    @Param() { chatId }: ChatParamDto,
    @Body() { duration }: MuteDto,
  ): Promise<void> {
    await setMute(this.deps, auth.userId, chatId, duration);
  }

  @Delete(':chatId/mute')
  @HttpCode(204)
  async unmute(@CurrentAuth() auth: Auth, @Param() { chatId }: ChatParamDto): Promise<void> {
    await setMute(this.deps, auth.userId, chatId, null);
  }

  @Put(':chatId/pins/:seq')
  @HttpCode(204)
  async pin(@CurrentAuth() auth: Auth, @Param() { chatId, seq }: PinParamDto): Promise<void> {
    await setPinned(this.deps, auth.userId, chatId, seq, true);
  }

  @Delete(':chatId/pins/:seq')
  @HttpCode(204)
  async unpin(@CurrentAuth() auth: Auth, @Param() { chatId, seq }: PinParamDto): Promise<void> {
    await setPinned(this.deps, auth.userId, chatId, seq, false);
  }

  private async view(auth: Auth, chatId: number) {
    const [view] = await chatViews(this.deps.db, auth.userId, [BigInt(chatId)]);
    if (!view) throw apiError('CHAT_NOT_FOUND');
    return view;
  }
}
