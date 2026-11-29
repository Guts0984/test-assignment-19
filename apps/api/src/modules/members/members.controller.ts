import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { CurrentAuth, type Auth } from '../../common/auth';
import { DEPS, type Deps } from '../core/deps';
import { ChatParamDto } from '../messages/dto/messages.dto';
import { addMembers, leaveChat, removeMember } from './flows/add-remove';
import { changeRole, transferOwnership } from './flows/roles';
import {
  AddMembersDto,
  MemberListDto,
  MemberParamDto,
  MembersQueryDto,
  RoleDto,
  TransferDto,
} from './members.dto';
import { listMembers } from './members.repo';

@ApiTags('members')
@Controller('chats/:chatId')
export class MembersController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get('members')
  @ZodResponse({ status: 200, type: MemberListDto })
  list(
    @CurrentAuth() auth: Auth,
    @Param() { chatId }: ChatParamDto,
    @Query() query: MembersQueryDto,
  ) {
    return listMembers(this.deps, auth.userId, chatId, query);
  }

  @Post('members')
  @HttpCode(204)
  async add(
    @CurrentAuth() auth: Auth,
    @Param() { chatId }: ChatParamDto,
    @Body() { userIds }: AddMembersDto,
  ): Promise<void> {
    await addMembers(this.deps, auth.userId, chatId, userIds);
  }

  @Delete('members/:userId')
  @HttpCode(204)
  async remove(
    @CurrentAuth() auth: Auth,
    @Param() { chatId, userId }: MemberParamDto,
  ): Promise<void> {
    await removeMember(this.deps, auth.userId, chatId, userId);
  }

  @Post('leave')
  @HttpCode(204)
  async leave(@CurrentAuth() auth: Auth, @Param() { chatId }: ChatParamDto): Promise<void> {
    await leaveChat(this.deps, auth.userId, chatId);
  }

  @Put('members/:userId/role')
  @HttpCode(204)
  async role(
    @CurrentAuth() auth: Auth,
    @Param() { chatId, userId }: MemberParamDto,
    @Body() { role }: RoleDto,
  ): Promise<void> {
    await changeRole(this.deps, auth.userId, chatId, { userId, role });
  }

  @Post('owner')
  @HttpCode(204)
  async transfer(
    @CurrentAuth() auth: Auth,
    @Param() { chatId }: ChatParamDto,
    @Body() { userId }: TransferDto,
  ): Promise<void> {
    await transferOwnership(this.deps, auth.userId, chatId, userId);
  }
}
