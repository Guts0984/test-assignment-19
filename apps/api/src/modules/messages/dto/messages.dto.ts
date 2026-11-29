import {
  chatParamSchema,
  deleteQuerySchema,
  editMessageSchema,
  historyQuerySchema,
  historySchema,
  messageParamSchema,
  reactionSchema,
  sendMessageSchema,
  sentSchema,
} from '@messenger/shared/schemas/api/messages';
import { createZodDto } from 'nestjs-zod';

export class ChatParamDto extends createZodDto(chatParamSchema) {}
export class MessageParamDto extends createZodDto(messageParamSchema) {}
export class SendMessageDto extends createZodDto(sendMessageSchema) {}
export class EditMessageDto extends createZodDto(editMessageSchema) {}
export class DeleteQueryDto extends createZodDto(deleteQuerySchema) {}
export class ReactionDto extends createZodDto(reactionSchema) {}
export class HistoryQueryDto extends createZodDto(historyQuerySchema) {}
export class HistoryDto extends createZodDto(historySchema) {}
export class SentDto extends createZodDto(sentSchema) {}
