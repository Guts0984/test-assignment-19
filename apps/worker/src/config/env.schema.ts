import { z } from 'zod';
import {
  csvVar,
  enumVar,
  intVar,
  portVar,
  requiredUrlVar,
  secretVar,
  textVar,
} from '@messenger/shared/env/fields';
import { RULES } from '@messenger/shared/rules/constants';

export const envSchema = z
  .object({
    NODE_ENV: enumVar(['production', 'development', 'test'], 'production'),
    LOG_LEVEL: enumVar(['debug', 'info', 'warn', 'error', 'silent'], 'info'),
    DATABASE_URL: requiredUrlVar(),
    DB_POOL_SIZE: intVar(20, 1),
    REDIS_URL: requiredUrlVar(),
    APP_PUBLIC_URL: textVar('http://localhost:8080'),
    S3_ENDPOINT: textVar('http://minio:9000'),
    S3_REGION: textVar('us-east-1'),
    S3_BUCKET: textVar('files'),
    S3_ACCESS_KEY: secretVar(3),
    S3_SECRET_KEY: secretVar(),
    ORPHAN_UPLOAD_TTL_HOURS: intVar(24, 1),
    SYNC_MAX_AGE_DAYS: intVar(RULES.syncMaxAgeDays, 1),
    RETENTION_DAYS: intVar(30, 1),
    RETENTION_INTERVAL_MS: intVar(60_000, 100),
    PUSH_STUB_URL: textVar('http://push-stub:4000'),
    PUSH_SIGNING_SECRET: secretVar(32),
    PUSH_TIMEOUT_MS: intVar(3000, 1),
    PUSH_GROUP_WINDOW_MS: intVar(RULES.pushGroupWindowMs, 1),
    PUSH_MAX_ATTEMPTS: intVar(10, 1),
    PUSH_BACKOFF_BASE_MS: intVar(1000, 1),
    SMTP_HOST: textVar('mail'),
    SMTP_PORT: portVar(1025),
    MAIL_FROM: textVar('noreply@messenger.local'),
    WORKER_CONCURRENCY: intVar(50, 1),
    JOB_MAX_ATTEMPTS: intVar(5, 1),
    JOB_BACKOFF_BASE_MS: intVar(1000, 1),
    JOB_LEASE_MS: intVar(15_000, 100),
    RECONCILE_INTERVAL_MS: intVar(200, 10),
    RECONCILE_BATCH: intVar(1000, 1),
    FANOUT_BATCH_SIZE: intVar(500, 1),
    LINK_PREVIEW_TIMEOUT_MS: intVar(5000, 1),
    LINK_PREVIEW_MAX_BYTES: intVar(1_048_576, 1),
    LINK_PREVIEW_MAX_REDIRECTS: intVar(3),
    LINK_PREVIEW_TEST_ALLOW_HOSTS: csvVar(),
    PRESENCE_TTL_MS: intVar(3000, 200),
    PRESENCE_GRACE_MS: intVar(5000),
    CLOCK_MODE: enumVar(['system', 'test'], 'system'),
  })
  .refine((value) => value.CLOCK_MODE === 'system' || value.NODE_ENV !== 'production', {
    path: ['CLOCK_MODE'],
    error: 'the test clock is not allowed in production',
  })
  .refine(
    (value) => value.LINK_PREVIEW_TEST_ALLOW_HOSTS.length === 0 || value.NODE_ENV === 'test',
    {
      path: ['LINK_PREVIEW_TEST_ALLOW_HOSTS'],
      error: 'allowed only when NODE_ENV=test',
    },
  );

export type Env = Readonly<z.infer<typeof envSchema>>;
