import { env } from './config/env';
import { createApp } from './create-app';

const main = async (): Promise<void> => {
  const app = await createApp(env);
  await app.listen(env.API_PORT);
};

main().catch((error: unknown) => {
  const cause = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`api failed to start: ${cause}\n`);
  process.exit(1);
});
