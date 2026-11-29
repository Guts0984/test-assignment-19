import { parseEnv } from '@messenger/shared/env/parse-env';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { envSchema as dbSchema } from '../../../../packages/db/src/config/env.schema';
import { envSchema as apiSchema } from '../../../../apps/api/src/config/env.schema';
import { publicEnvSchema } from '../../../../apps/web/src/config/env.public.schema';
import { envSchema as webSchema } from '../../../../apps/web/src/config/env.schema';
import { envSchema as workerSchema } from '../../../../apps/worker/src/config/env.schema';
import { envSchema as seedSchema } from '../../../seed/src/config/env.schema';
import { envSchema as e2eSchema } from '../../../../tests/e2e/src/config/env.schema';
import { envSchema as stackSchema } from '../../../../tests/stack/src/config/env.schema';
import { envSchema as stubSchema } from '../../../../services/push-stub/src/config/env.schema';
import { envSchema as loadSchema } from '../../../load/src/config/env.schema';
import { envSchema as perfSchema } from '../../../perf/src/config/env.schema';
import { parseDotenv, parsePlanVariables, readRepoFile } from './env-files';

// Every schema is an object schema, possibly refined; both kinds expose `shape`.
const apps: readonly (readonly [string, z.ZodObject])[] = [
  ['db', dbSchema],
  ['api', apiSchema],
  ['worker', workerSchema],
  ['web', webSchema],
  ['web (public)', publicEnvSchema],
  ['push-stub', stubSchema],
  ['load', loadSchema],
  ['perf', perfSchema],
  ['seed', seedSchema],
  ['stack tests', stackSchema],
  ['e2e tests', e2eSchema],
];

const example = parseDotenv(readRepoFile('.env.example'));
const planned = parsePlanVariables(readRepoFile('plan.md'));
const sensitive = new Set(planned.filter((v) => v.sensitive).map((v) => v.name));
const exampleEnv: Record<string, string> = Object.fromEntries(example);
const secretsOnly: Record<string, string> = Object.fromEntries(
  [...example].filter(([name]) => sensitive.has(name)),
);

describe('.env.example and plan.md', () => {
  it('list exactly the same variables', () => {
    const names = planned.map((v) => v.name).sort();
    expect(names.length).toBeGreaterThan(100);
    expect([...example.keys()].sort()).toEqual(names);
  });

  it('puts a comment above every variable', () => {
    const lines = readRepoFile('.env.example').split('\n');
    const bare = lines.filter(
      (line, index) => /^[A-Z0-9_]+=/.test(line) && !lines[index - 1]?.startsWith('#'),
    );
    expect(bare).toEqual([]);
  });
});

describe.each(apps)('%s env', (_app, schema) => {
  const keys = Object.keys(schema.shape);

  it('declares only variables present in .env.example', () => {
    expect(keys.filter((key) => !example.has(key))).toEqual([]);
  });

  it('starts from a plain copy of .env.example', () => {
    expect(parseEnv(schema, exampleEnv)).toMatchObject({ ok: true });
  });

  it('fails fast without any one of its secrets', () => {
    for (const key of keys.filter((name) => sensitive.has(name))) {
      const result = parseEnv(schema, { ...exampleEnv, [key]: undefined });
      expect(result.ok, `${key} must be required`).toBe(false);
    }
  });

  it('defaults every non-sensitive variable to the .env.example value', () => {
    const defaults = parseEnv(schema, secretsOnly);
    const copied = parseEnv(schema, exampleEnv);
    if (!defaults.ok || !copied.ok) throw new Error('environment did not parse');
    // Host-view addresses differ on purpose: compose supplies the in-network ones (A-52).
    const hostView = new Set(['S3_ENDPOINT', 'PUSH_STUB_URL', 'SMTP_HOST']);
    const values = (parsed: object) => parsed as Readonly<Record<string, unknown>>;
    const differing = keys.filter(
      (key) =>
        !hostView.has(key) &&
        !sensitive.has(key) &&
        JSON.stringify(values(defaults.value)[key]) !== JSON.stringify(values(copied.value)[key]),
    );
    expect(differing).toEqual([]);
  });
});

describe('production safety switches', () => {
  it.each([
    ['api', apiSchema],
    ['worker', workerSchema],
  ] as const)('%s refuses the test clock in production', (_app, schema) => {
    const testClock = { ...exampleEnv, CLOCK_MODE: 'test' };
    expect(parseEnv(schema, { ...testClock, NODE_ENV: 'production' }).ok).toBe(false);
    expect(parseEnv(schema, { ...testClock, NODE_ENV: 'test' }).ok).toBe(true);
  });

  it('worker refuses the link preview allowlist outside tests', () => {
    const allow = { ...exampleEnv, LINK_PREVIEW_TEST_ALLOW_HOSTS: 'localhost' };
    expect(parseEnv(workerSchema, allow).ok).toBe(false);
    expect(parseEnv(workerSchema, { ...allow, NODE_ENV: 'test' }).ok).toBe(true);
  });
});
