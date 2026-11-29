import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { poll } from '../../../../apps/api/test/attacker/poll';
import { env } from '../config/env';

const root = resolve(__dirname, '../../../..');

/**
 * `docker compose` on the running stack. The project name comes from
 * COMPOSE_PROJECT_NAME, which compose reads itself.
 */
export const compose = (args: readonly string[], profile?: string): string =>
  execFileSync(
    profile ? 'env' : 'docker',
    profile ? [`ENV_PROFILE_FILE=${profile}`, 'docker', 'compose', ...args] : ['compose', ...args],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 },
  );

export const killService = (service: string): void => {
  compose(['kill', '-s', 'KILL', service]);
};

/** Starts a service and waits until it is healthy. */
export const startService = (service: string): void => {
  compose(['up', '-d', '--wait', '--no-deps', service]);
};

/** Recreates services, optionally with another limit profile. */
export const recreate = (services: readonly string[], profile?: string): void => {
  compose(['up', '-d', '--wait', '--no-deps', '--force-recreate', ...services], profile);
};

export const flushRedis = (): void => {
  compose([
    'exec',
    '-T',
    'redis',
    'sh',
    '-c',
    'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning FLUSHALL',
  ]);
};

/** Waits until nginx reaches a living api copy again. */
export const waitForStack = async (): Promise<void> => {
  await poll(
    async () => (await fetch(`${env.APP_PUBLIC_URL}/api/health`)).ok,
    'the stack to answer',
    60_000,
  );
};

/**
 * Runs a script in a throwaway container on the stack's network: another machine, with
 * its own address, as far as nginx can tell.
 */
export const fromAnotherHost = (script: string): string =>
  compose([
    'run',
    '--rm',
    '--no-deps',
    '-T',
    '-w',
    '/app/scripts/load',
    'worker',
    'node',
    '-e',
    script,
  ]);
