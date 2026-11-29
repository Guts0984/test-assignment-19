import {
  addMembersSchema,
  memberListSchema,
  memberParamSchema,
  membersQuerySchema,
  roleSchema,
  transferSchema,
} from '@messenger/shared/schemas/api/chats';
import { createZodDto } from 'nestjs-zod';

export class AddMembersDto extends createZodDto(addMembersSchema) {}
export class MemberListDto extends createZodDto(memberListSchema) {}
export class MemberParamDto extends createZodDto(memberParamSchema) {}
export class MembersQueryDto extends createZodDto(membersQuerySchema) {}
export class RoleDto extends createZodDto(roleSchema) {}
export class TransferDto extends createZodDto(transferSchema) {}
