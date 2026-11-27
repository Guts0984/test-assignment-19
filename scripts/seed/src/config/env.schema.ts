import {
  boolVar,
  enumVar,
  intVar,
  requiredUrlVar,
  secretVar,
  textVar,
} from '@messenger/shared/env/fields';
import { z } from 'zod';

export const envSchema = z.object({
  DATABASE_URL: requiredUrlVar(),
  SEED_ENABLED: boolVar(true),
  SEED_PROFILE: enumVar(['full', 'small'], 'full'),
  SEED_RANDOM_SEED: intVar(42),
  SEED_DEMO_PASSWORD: secretVar(12),
  PUSH_TOKEN_SECRET: secretVar(32),
  S3_ENDPOINT: textVar('http://minio:9000'),
  S3_REGION: textVar('us-east-1'),
  S3_BUCKET: textVar('files'),
  S3_ACCESS_KEY: secretVar(3),
  S3_SECRET_KEY: secretVar(),
});

export type Env = Readonly<z.infer<typeof envSchema>>;
