import { requiredUrlVar } from '@messenger/shared/env/fields';
import { z } from 'zod';

/** Used by the database tooling and tests; apps pass their own URL to the client. */
export const envSchema = z.object({
  DATABASE_URL: requiredUrlVar(),
});

export type Env = Readonly<z.infer<typeof envSchema>>;
