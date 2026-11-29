import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { apiError } from '../../common/api-error';
import { CurrentAuth, type Auth } from '../../common/auth';
import { ChatViewDto } from '../chats/chats.dto';
import { chatViews } from '../chats/repo/views';
import { DEPS, type Deps } from '../core/deps';
import { ChatParamDto } from '../messages/dto/messages.dto';
import { joinByInvite, previewInvite } from './flows/join';
import { createInvite, listInvites, revokeInvite } from './flows/manage';
import {
  CreatedInviteDto,
  CreateInviteDto,
  InviteListDto,
  InviteParamDto,
  InvitePreviewDto,
  InviteTokenParamDto,
} from './invites.dto';

@ApiTags('invites')
@Controller()
export class InvitesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Post('chats/:chatId/invites')
  @HttpCode(201)
  @ZodResponse({ status: 201, type: CreatedInviteDto })
  create(
    @CurrentAuth() auth: Auth,
    @Param() { chatId }: ChatParamDto,
    @Body() body: CreateInviteDto,
  ) {
    return createInvite(this.deps, auth.userId, chatId, body);
  }

  @Get('chats/:chatId/invites')
  @ZodResponse({ status: 200, type: InviteListDto })
  list(@CurrentAuth() auth: Auth, @Param() { chatId }: ChatParamDto) {
    return listInvites(this.deps, auth.userId, chatId);
  }

  @Delete('chats/:chatId/invites/:inviteId')
  @HttpCode(204)
  async revoke(
    @CurrentAuth() auth: Auth,
    @Param() { chatId, inviteId }: InviteParamDto,
  ): Promise<void> {
    await revokeInvite(this.deps, auth.userId, chatId, inviteId);
  }

  @Get('invites/:token')
  @ZodResponse({ status: 200, type: InvitePreviewDto })
  preview(@CurrentAuth() auth: Auth, @Param() { token }: InviteTokenParamDto) {
    return previewInvite(this.deps, auth.userId, token);
  }

  @Post('invites/:token/join')
  @HttpCode(200)
  @ZodResponse({ status: 200, type: ChatViewDto })
  async join(@CurrentAuth() auth: Auth, @Param() { token }: InviteTokenParamDto) {
    const chatId = await joinByInvite(this.deps, auth.userId, token);
    const [view] = await chatViews(this.deps.db, auth.userId, [BigInt(chatId)]);
    if (!view) throw apiError('CHAT_NOT_FOUND');
    return view;
  }
}
