import {
  createdInviteSchema,
  createInviteSchema,
  inviteListSchema,
  inviteParamSchema,
  invitePreviewSchema,
  inviteTokenParamSchema,
} from '@messenger/shared/schemas/api/chats';
import { createZodDto } from 'nestjs-zod';

export class CreateInviteDto extends createZodDto(createInviteSchema) {}
export class CreatedInviteDto extends createZodDto(createdInviteSchema) {}
export class InviteListDto extends createZodDto(inviteListSchema) {}
export class InviteParamDto extends createZodDto(inviteParamSchema) {}
export class InvitePreviewDto extends createZodDto(invitePreviewSchema) {}
export class InviteTokenParamDto extends createZodDto(inviteTokenParamSchema) {}
