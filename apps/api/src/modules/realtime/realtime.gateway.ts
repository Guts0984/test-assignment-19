import { REALTIME_EVENT, realtimeSchema } from '@messenger/shared/realtime/messages';
import { Inject, type OnApplicationShutdown } from '@nestjs/common';
import {
  WebSocketGateway,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { createRuntime, type Runtime, type RuntimeDeps } from './hub/runtime';

export const RUNTIME_DEPS = Symbol('RUNTIME_DEPS');

@WebSocketGateway()
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnApplicationShutdown
{
  private runtime?: Runtime;

  constructor(@Inject(RUNTIME_DEPS) private readonly deps: RuntimeDeps) {}

  afterInit(server: Server): void {
    const runtime = createRuntime(server, this.deps);
    server.use(runtime.handshake);
    server.on(REALTIME_EVENT, (payload: unknown, ack?: () => void) => {
      const message = realtimeSchema.safeParse(payload);
      if (!message.success) return;
      void runtime.hub
        .handle(message.data)
        .catch(() => undefined)
        .finally(() => ack?.());
    });
    this.runtime = runtime;
  }

  async handleConnection(socket: Socket): Promise<void> {
    await this.runtime?.connected(socket);
  }

  async handleDisconnect(socket: Socket): Promise<void> {
    await this.runtime?.disconnected(socket);
  }

  onApplicationShutdown(): void {
    this.runtime?.stop();
  }
}
