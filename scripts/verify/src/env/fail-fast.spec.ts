import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDotenv, readRepoFile, repoRoot } from './env-files';

const example: Record<string, string> = Object.fromEntries(
  parseDotenv(readRepoFile('.env.example')),
);

/** Imports a built env.js in a fresh process, exactly as the app does at startup. */
const start = (dir: string, env: Record<string, string>) =>
  spawnSync(process.execPath, [resolve(repoRoot, dir, 'dist/config/env.js')], {
    env,
    encoding: 'utf8',
  });

describe.each([
  ['apps/api', 'JWT_ACCESS_SECRET'],
  ['apps/worker', 'PUSH_SIGNING_SECRET'],
  ['services/push-stub', 'PUSH_TOKEN_SECRET'],
  ['scripts/load', 'DATABASE_URL'],
  ['scripts/perf', 'DATABASE_URL'],
])('%s startup', (dir, secret) => {
  it('succeeds with the example environment', () => {
    expect(start(dir, example)).toMatchObject({ status: 0, stderr: '' });
  });

  it(`exits with a readable error when ${secret} is missing`, () => {
    const result = start(dir, { ...example, [secret]: '' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid environment');
    expect(result.stderr).toContain(secret);
  });

  it('does not echo a rejected secret', () => {
    const result = start(dir, { ...example, DATABASE_URL: 'not-a-url-hunter2' });
    expect(result.stderr).not.toContain('hunter2');
  });
});
