import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from '@messenger/shared/env/parse-env';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { envSchema } from '../config/env.schema';
import { buildDocument } from './document';

/** Writes the OpenAPI document without connecting to anything (Nest preview mode). */
const emit = async (): Promise<void> => {
  const placeholder = 'placeholder-used-only-to-build-the-document';
  const parsed = parseEnv(envSchema, {
    DATABASE_URL: 'postgresql://x:x@localhost:1/x',
    REDIS_URL: 'redis://localhost:1',
    JWT_ACCESS_SECRET: placeholder,
    S3_ACCESS_KEY: placeholder,
    S3_SECRET_KEY: placeholder,
    FILE_LINK_SIGNING_SECRET: placeholder,
    PUSH_TOKEN_SECRET: placeholder,
  });
  if (!parsed.ok) throw new Error(parsed.error);
  const app = await NestFactory.create(AppModule.register(parsed.value), {
    preview: true,
    logger: false,
    abortOnError: false,
  });
  app.setGlobalPrefix('api');
  const target = resolve(__dirname, '../../../web/src/shared/api/openapi.json');
  writeFileSync(target, `${JSON.stringify(buildDocument(app), null, 2)}\n`);
  await app.close();
};

emit().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
