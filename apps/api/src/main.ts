import { LISTEN_BACKLOG } from '@messenger/shared/rules/proxy';
import { env } from './config/env';
import { createApp } from './create-app';

const main = async (): Promise<void> => {
  const app = await createApp(env);
  await app.init();
  // Listening on the server itself: Nest's `listen` cannot pass a backlog.
  app.getHttpServer().listen(env.API_PORT, LISTEN_BACKLOG);
};

main().catch((error: unknown) => {
  const cause = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`api failed to start: ${cause}\n`);
  process.exit(1);
});
