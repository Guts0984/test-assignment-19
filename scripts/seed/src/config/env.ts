import { parseEnv } from '@messenger/shared/env/parse-env';
import { envSchema } from './env.schema';

const parsed = parseEnv(envSchema, process.env);
if (!parsed.ok) {
  process.stderr.write(`${parsed.error}\n`);
  process.exit(1);
}

export const env = parsed.value;

/** The raw environment, handed unchanged to child processes. */
export const childEnv: Readonly<Record<string, string | undefined>> = process.env;
