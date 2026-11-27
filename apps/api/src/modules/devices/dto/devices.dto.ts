import { deviceListSchema, pushTokenSchema } from '@messenger/shared/schemas/api/auth';
import { idParam } from '@messenger/shared/schemas/api/common';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class DeviceListDto extends createZodDto(deviceListSchema) {}
export class PushTokenDto extends createZodDto(pushTokenSchema) {}
export class DeviceParamDto extends createZodDto(z.strictObject({ deviceId: idParam })) {}
