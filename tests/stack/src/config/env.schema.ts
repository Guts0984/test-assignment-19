import { secretVar, textVar } from '@messenger/shared/env/fields';
import { z } from 'zod';

export const envSchema = z.object({
  APP_PUBLIC_URL: textVar('http://localhost:8080'),
  SEED_DEMO_PASSWORD: secretVar(12),
});

export type Env = Readonly<z.infer<typeof envSchema>>;
