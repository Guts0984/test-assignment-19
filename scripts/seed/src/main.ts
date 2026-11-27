import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { env } from './config/env';
import { runSeed } from './run-seed';

const started = performance.now();
const log = (line: string): void => {
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  process.stdout.write(`seed [${seconds}s] ${line}\n`);
};

const main = async (): Promise<void> => {
  if (!env.SEED_ENABLED) {
    log('disabled');
    return;
  }
  const result = await runSeed({
    databaseUrl: env.DATABASE_URL,
    profile: env.SEED_PROFILE,
    seed: env.SEED_RANDOM_SEED,
    demoPassword: env.SEED_DEMO_PASSWORD,
    pushTokenSecret: env.PUSH_TOKEN_SECRET,
    storage: {
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKey: env.S3_ACCESS_KEY,
      secretKey: env.S3_SECRET_KEY,
    },
    anchor: new Date(),
    workers: Math.min(4, availableParallelism()),
    workerScript: resolve(__dirname, 'infra/load-worker.js'),
    log,
  });
  log(result);
};

main().catch((error: unknown) => {
  process.stderr.write(
    `seed failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
