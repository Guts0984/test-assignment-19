import 'reflect-metadata';
import { UPSTREAM_KEEP_ALIVE_MS } from '@messenger/shared/rules/proxy';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { jsonBody } from './common/json-body';
import type { Env } from './config/env.schema';
import { RedisIoAdapter } from './infra/socket-adapter';
import { buildDocument } from './openapi/document';

const LOG_LEVELS = {
  debug: ['error', 'warn', 'log', 'debug'],
  info: ['error', 'warn', 'log'],
  warn: ['error', 'warn'],
  error: ['error'],
  silent: [],
} as const;

/** Routes whose body is not JSON. */
export const RAW_BODY_PATHS: readonly string[] = ['/api/files'];

export const createApp = async (env: Env): Promise<NestExpressApplication> => {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(env), {
    bodyParser: false,
    logger: [...LOG_LEVELS[env.LOG_LEVEL]],
    abortOnError: false,
  });
  const server = app.getHttpServer();
  server.keepAliveTimeout = UPSTREAM_KEEP_ALIVE_MS;
  server.headersTimeout = UPSTREAM_KEEP_ALIVE_MS + 1_000;
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cookieParser());
  app.use(jsonBody(env.API_BODY_LIMIT_BYTES, RAW_BODY_PATHS));
  app.enableCors({
    origin: env.CORS_ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()),
    credentials: true,
  });
  app.useWebSocketAdapter(new RedisIoAdapter(app, env));
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  SwaggerModule.setup('docs', app, () => buildDocument(app));
  return app;
};
