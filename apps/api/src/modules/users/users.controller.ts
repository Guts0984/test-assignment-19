import type { Db } from '@messenger/db/client';
import type { Clock } from '@messenger/shared/clock/clock';
import { Body, Controller, Get, Inject, Param, Patch, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { apiError } from '../../common/api-error';
import { CurrentAuth, type Auth } from '../../common/auth';
import { IpLimit } from '../../common/ip-limit.guard';
import type { Publisher } from '../../infra/publisher';
import { CLOCK, DB, PUBLISHER } from '../../infra/tokens';
import { readMe } from '../auth/repo/me.repo';
import {
  MeDto,
  ProfileDto,
  UpdateMeDto,
  UserListDto,
  UserParamDto,
  UserSearchDto,
} from './dto/users.dto';
import { readProfile, searchUsers, setHideLastSeen } from './repo/users.repo';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PUBLISHER) private readonly publisher: Publisher,
  ) {}

  @Get('me')
  @ZodResponse({ status: 200, type: MeDto })
  me(@CurrentAuth() auth: Auth) {
    return readMe(this.db, auth.userId);
  }

  @Patch('me')
  @ZodResponse({ status: 200, type: MeDto })
  async updateMe(@CurrentAuth() auth: Auth, @Body() body: UpdateMeDto) {
    await setHideLastSeen(this.db, auth.userId, body.hideLastSeen, await this.clock.now());
    this.publisher.hintUser(Number(auth.userId));
    return readMe(this.db, auth.userId);
  }

  @Get()
  @IpLimit('search')
  @ZodResponse({ status: 200, type: UserListDto })
  async search(@CurrentAuth() auth: Auth, @Query() { query }: UserSearchDto) {
    return { users: await searchUsers(this.db, auth.userId, query) };
  }

  @Get(':userId')
  @ZodResponse({ status: 200, type: ProfileDto })
  async profile(@CurrentAuth() auth: Auth, @Param() { userId }: UserParamDto) {
    const profile = await readProfile(this.db, auth.userId, BigInt(userId));
    if (!profile) throw apiError('NOT_FOUND');
    return profile;
  }
}
