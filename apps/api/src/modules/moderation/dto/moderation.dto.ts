import {
  moderatedUserListSchema,
  userParamSchema,
  userSearchSchema,
} from '@messenger/shared/schemas/api/users';
import { createZodDto } from 'nestjs-zod';

export class ModeratedUserListDto extends createZodDto(moderatedUserListSchema) {}
export class ModeratedUserParamDto extends createZodDto(userParamSchema) {}
export class ModeratedUserSearchDto extends createZodDto(userSearchSchema) {}
