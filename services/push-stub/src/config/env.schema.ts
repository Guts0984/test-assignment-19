import { z } from 'zod';
import {
  boolVar,
  enumVar,
  intVar,
  portVar,
  ratioVar,
  secretVar,
  textVar,
} from '@messenger/shared/env/fields';

export const envSchema = z.object({
  NODE_ENV: enumVar(['production', 'development', 'test'], 'production'),
  LOG_LEVEL: enumVar(['debug', 'info', 'warn', 'error', 'silent'], 'info'),
  PUSH_STUB_PORT: portVar(4000),
  PUSH_SIGNING_SECRET: secretVar(32),
  PUSH_TOKEN_SECRET: secretVar(32),
  PUSH_STUB_ADMIN_TOKEN: secretVar(),
  PUSH_STUB_DATA_DIR: textVar('/data'),
  PUSH_STUB_CHAOS: boolVar(false),
  PUSH_STUB_CHAOS_FAIL_EVERY: intVar(5, 1),
  PUSH_STUB_CHAOS_INVALID_RATE: ratioVar(0.02),
  PUSH_STUB_CHAOS_DELAY_RATE: ratioVar(0.05),
  PUSH_STUB_CHAOS_DELAY_MS: intVar(10_000),
});

export type Env = Readonly<z.infer<typeof envSchema>>;
