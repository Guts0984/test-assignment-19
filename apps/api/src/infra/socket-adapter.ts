import type { IncomingMessage } from 'node:http';
import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import type { Env } from '../config/env.schema';

const MAX_FRAME_BYTES = 16_384;

/**
 * Socket.IO over the Redis adapter, websocket only: with no long polling, any api copy
 * can take a connection and the proxy needs no sticky sessions.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly clients: Redis[] = [];

  constructor(
    app: INestApplicationContext,
    private readonly env: Env,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const allowed = new Set(this.env.CORS_ALLOWED_ORIGINS.split(',').map((o) => o.trim()));
    const server = super.createIOServer(port, {
      ...options,
      transports: ['websocket'],
      maxHttpBufferSize: MAX_FRAME_BYTES,
      cors: { origin: [...allowed], credentials: true },
      // A browser always sends its origin; other clients need not.
      allowRequest: (request: IncomingMessage, done: (e: null, ok: boolean) => void) => {
        const { origin } = request.headers;
        done(null, origin === undefined || allowed.has(origin));
      },
    }) as Server;
    const publisher = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null });
    const subscriber = publisher.duplicate();
    for (const client of [publisher, subscriber]) client.on('error', () => undefined);
    this.clients.push(publisher, subscriber);
    // How long a removal or revocation waits for the other copies to confirm.
    server.adapter(createAdapter(publisher, subscriber, { requestsTimeout: 2000 }));
    return server;
  }

  override async close(server: Server): Promise<void> {
    await super.close(server);
    for (const client of this.clients) client.disconnect();
  }
}
