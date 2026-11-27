import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from '@messenger/shared/env/parse-env';
import { rawEnv } from '../../src/config/env.raw';
import { envSchema, type Env } from '../../src/config/env.schema';

const root = resolve(__dirname, '../../../..');

const overlay = (name: 'test-load' | 'limiter'): Record<string, string> =>
  Object.fromEntries(
    readFileSync(resolve(root, `env/${name}.env`), 'utf8')
      .split('\n')
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => line.split(/=(.*)/s).slice(0, 2) as [string, string]),
  );

export type Profile = 'test-load' | 'limiter';

/** The environment of a process under test: `.env`, then the profile, then extras. */
export const testEnv = (
  profile: Profile,
  extra: Readonly<Record<string, string>>,
): Record<string, string> => ({
  ...(rawEnv as Record<string, string>),
  ...overlay(profile),
  CLOCK_MODE: 'test',
  LOG_LEVEL: 'warn',
  ...extra,
});

export const parsedEnv = (source: Record<string, string>): Env => {
  const parsed = parseEnv(envSchema, source);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};
