import { meSchema } from '@messenger/shared/schemas/api/auth';
import {
  profileSchema,
  updateMeSchema,
  userListSchema,
  userParamSchema,
  userSearchSchema,
} from '@messenger/shared/schemas/api/users';
import { createZodDto } from 'nestjs-zod';

export class MeDto extends createZodDto(meSchema) {}
export class UpdateMeDto extends createZodDto(updateMeSchema) {}
export class UserSearchDto extends createZodDto(userSearchSchema) {}
export class UserListDto extends createZodDto(userListSchema) {}
export class UserParamDto extends createZodDto(userParamSchema) {}
export class ProfileDto extends createZodDto(profileSchema) {}
