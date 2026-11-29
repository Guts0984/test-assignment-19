import {
  chatListQuerySchema,
  chatListSchema,
  chatViewSchema,
  createDirectSchema,
  createGroupSchema,
  muteSchema,
  pinParamSchema,
  updateChatSchema,
} from '@messenger/shared/schemas/api/chats';
import { createZodDto } from 'nestjs-zod';

export class ChatListQueryDto extends createZodDto(chatListQuerySchema) {}
export class ChatListDto extends createZodDto(chatListSchema) {}
export class ChatViewDto extends createZodDto(chatViewSchema) {}
export class CreateDirectDto extends createZodDto(createDirectSchema) {}
export class CreateGroupDto extends createZodDto(createGroupSchema) {}
export class UpdateChatDto extends createZodDto(updateChatSchema) {}
export class MuteDto extends createZodDto(muteSchema) {}
export class PinParamDto extends createZodDto(pinParamSchema) {}
