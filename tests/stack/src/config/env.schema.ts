import { intVar, portVar, requiredUrlVar, secretVar, textVar } from '@messenger/shared/env/fields';
import { RULES } from '@messenger/shared/rules/constants';
import { z } from 'zod';

export const envSchema = z.object({
  APP_PUBLIC_URL: textVar('http://localhost:8080'),
  SEED_DEMO_PASSWORD: secretVar(12),
  PUSH_STUB_ADMIN_TOKEN: secretVar(),
  PUSH_STUB_PORT: portVar(4000),
  MAILPIT_UI_PORT: portVar(8025),
  DATABASE_URL: requiredUrlVar(),
  PUSH_TOKEN_SECRET: secretVar(),
  API1_PORT: portVar(3001),
  FILE_MAX_BYTES: intVar(RULES.fileMaxBytes, 1),
});

export type Env = Readonly<z.infer<typeof envSchema>>;
