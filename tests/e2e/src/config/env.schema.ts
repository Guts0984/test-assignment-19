import { portVar, requiredUrlVar, secretVar, textVar } from '@messenger/shared/env/fields';
import { z } from 'zod';

export const envSchema = z.object({
  APP_PUBLIC_URL: textVar('http://localhost:8080'),
  DATABASE_URL: requiredUrlVar(),
  PUSH_STUB_ADMIN_TOKEN: secretVar(),
  PUSH_STUB_PORT: portVar(4000),
  MAILPIT_UI_PORT: portVar(8025),
});

export type Env = Readonly<z.infer<typeof envSchema>>;
