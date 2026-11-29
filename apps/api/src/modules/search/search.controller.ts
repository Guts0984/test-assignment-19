import { searchRequestSchema, searchResultSchema } from '@messenger/shared/schemas/api/messages';
import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { CurrentAuth, type Auth } from '../../common/auth';
import { IpLimit } from '../../common/ip-limit.guard';
import { DEPS, type Deps } from '../core/deps';
import { search } from './search.flows';

class SearchRequestDto extends createZodDto(searchRequestSchema) {}
class SearchResultDto extends createZodDto(searchResultSchema) {}

@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  @IpLimit('search')
  @ZodResponse({ status: 200, type: SearchResultDto })
  search(@CurrentAuth() auth: Auth, @Query() query: SearchRequestDto) {
    return search(this.deps, auth.userId, query);
  }
}
