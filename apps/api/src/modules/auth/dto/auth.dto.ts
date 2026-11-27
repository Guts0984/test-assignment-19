import {
  acceptedSchema,
  confirmSchema,
  loginSchema,
  registerSchema,
  resetConfirmSchema,
  resetRequestSchema,
  sessionSchema,
} from '@messenger/shared/schemas/api/auth';
import { createZodDto } from 'nestjs-zod';

export class RegisterDto extends createZodDto(registerSchema) {}
export class ConfirmDto extends createZodDto(confirmSchema) {}
export class LoginDto extends createZodDto(loginSchema) {}
export class ResetRequestDto extends createZodDto(resetRequestSchema) {}
export class ResetConfirmDto extends createZodDto(resetConfirmSchema) {}
export class AcceptedDto extends createZodDto(acceptedSchema) {}
export class SessionDto extends createZodDto(sessionSchema) {}
