import { z } from 'zod';
import { intVar, textVar } from '@messenger/shared/env/fields';
import { RULES } from '@messenger/shared/rules/constants';

export const publicEnvSchema = z.object({
  NEXT_PUBLIC_API_BASE_URL: textVar(''),
  NEXT_PUBLIC_SOCKET_URL: textVar(''),
  NEXT_PUBLIC_PUSH_STUB_PATH: textVar('/push-stub'),
  NEXT_PUBLIC_FILE_MAX_BYTES: intVar(RULES.fileMaxBytes, 1),
});

export type PublicEnv = Readonly<z.infer<typeof publicEnvSchema>>;
