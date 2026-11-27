import { parseEnv } from '@messenger/shared/env/parse-env';
import { publicEnvSchema } from './env.public.schema';

// Next.js inlines NEXT_PUBLIC_* only where each name is written out literally.
const parsed = parseEnv(publicEnvSchema, {
  NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL,
  NEXT_PUBLIC_SOCKET_URL: process.env.NEXT_PUBLIC_SOCKET_URL,
  NEXT_PUBLIC_PUSH_STUB_PATH: process.env.NEXT_PUBLIC_PUSH_STUB_PATH,
  NEXT_PUBLIC_FILE_MAX_BYTES: process.env.NEXT_PUBLIC_FILE_MAX_BYTES,
});
if (!parsed.ok) throw new Error(parsed.error);

export const publicEnv = parsed.value;
