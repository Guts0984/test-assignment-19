import { z } from 'zod';
import { enumVar, intVar, requiredUrlVar, secretVar, textVar } from '@messenger/shared/env/fields';

export const envSchema = z.object({
  DATABASE_URL: requiredUrlVar(),
  SEED_DEMO_PASSWORD: secretVar(12),
  PERF_BASE_URL: textVar('http://localhost:8080'),
  PERF_SAMPLES: intVar(500, 10),
  PERF_CONCURRENCY: intVar(4, 1),
  PERF_BIG_MEMBERS: intVar(10_000, 2),
  PERF_BIG_SENDS: intVar(100, 10),
  PERF_BIG_CONCURRENCY: intVar(1, 1),
  PERF_REPORT_ONLY: enumVar(['true', 'false'], 'false'),
});

export type Env = Readonly<z.infer<typeof envSchema>>;
