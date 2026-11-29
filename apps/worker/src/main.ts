import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { env } from './config/env';
import { WorkerModule } from './worker.module';

const main = async (): Promise<void> => {
  const app = await NestFactory.createApplicationContext(WorkerModule.register(env), {
    logger: env.LOG_LEVEL === 'silent' ? false : ['error', 'warn'],
    abortOnError: false,
  });
  app.enableShutdownHooks();
  process.stdout.write('worker ready\n');
};

main().catch((error: unknown) => {
  const cause = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`worker failed to start: ${cause}\n`);
  process.exit(1);
});
