import { z } from 'zod';
import { enumVar, textVar } from '@messenger/shared/env/fields';

export const envSchema = z.object({
  NODE_ENV: enumVar(['production', 'development', 'test'], 'production'),
  API_INTERNAL_URL: textVar('http://nginx'),
});

export type Env = Readonly<z.infer<typeof envSchema>>;
