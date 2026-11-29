import { z } from 'zod';
import {
  enumVar,
  intVar,
  ratioVar,
  requiredUrlVar,
  secretVar,
  textVar,
} from '@messenger/shared/env/fields';

export const envSchema = z.object({
  NODE_ENV: enumVar(['production', 'development', 'test'], 'production'),
  LOG_LEVEL: enumVar(['debug', 'info', 'warn', 'error', 'silent'], 'info'),
  DATABASE_URL: requiredUrlVar(),
  SEED_DEMO_PASSWORD: secretVar(12),
  PUSH_STUB_ADMIN_TOKEN: secretVar(),
  LOAD_BASE_URL: textVar('http://localhost:8080'),
  LOAD_USERS: intVar(1000, 2),
  LOAD_DEVICES: intVar(3, 1),
  LOAD_DURATION_S: intVar(600, 1),
  LOAD_MSG_RATE: intVar(50, 1),
  LOAD_DROP_RATE: ratioVar(0.1),
  LOAD_GROUP_SIZE: intVar(6, 3),
  LOAD_SEED: intVar(1, 0),
  /** Seconds into the run at which Redis is flushed; 0 never. */
  LOAD_FLUSH_AT_S: intVar(0, 0),
  REDIS_URL: requiredUrlVar(),
});

export type Env = Readonly<z.infer<typeof envSchema>>;
