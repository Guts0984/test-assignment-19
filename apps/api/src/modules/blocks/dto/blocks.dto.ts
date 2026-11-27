import { blockListSchema, userParamSchema } from '@messenger/shared/schemas/api/users';
import { createZodDto } from 'nestjs-zod';

export class BlockListDto extends createZodDto(blockListSchema) {}
export class BlockParamDto extends createZodDto(userParamSchema) {}
