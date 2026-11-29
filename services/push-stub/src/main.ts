import { env } from './config/env';
import { createStubServer } from './server';

const server = createStubServer(env);
server.listen(env.PUSH_STUB_PORT, () => {
  process.stdout.write(`push stub listening on ${env.PUSH_STUB_PORT}\n`);
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });
}
