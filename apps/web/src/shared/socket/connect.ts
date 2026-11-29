import {
  serverEvents,
  type ServerEvent,
  type ServerPayload,
} from '@messenger/shared/schemas/socket';
import { io, type Socket } from 'socket.io-client';

export type ServerHandlers = {
  readonly [E in ServerEvent]: (payload: ServerPayload<E>) => void;
};

export interface Connection {
  readonly socket: Socket;
  readonly emit: (event: string, payload: object) => Promise<unknown>;
  readonly close: () => void;
}

/** A websocket connection whose incoming events are validated before use. */
export const connect = (
  url: string,
  token: () => string | null,
  handlers: ServerHandlers,
): Connection => {
  const options = {
    transports: ['websocket'],
    auth: (send: (data: object) => void) => {
      send({ token: token() });
    },
    reconnectionDelayMax: 5000,
  };
  const socket = url ? io(url, options) : io(options);
  for (const event of Object.keys(serverEvents) as ServerEvent[]) {
    socket.on(event, (raw: unknown) => {
      const parsed = serverEvents[event].safeParse(raw);
      if (parsed.success) (handlers[event] as (p: unknown) => void)(parsed.data);
    });
  }
  return {
    socket,
    emit: (event, payload) =>
      socket.connected
        ? socket
            .timeout(5000)
            .emitWithAck(event, payload)
            .catch(() => null)
        : Promise.resolve(null),
    close: () => {
      socket.close();
    },
  };
};
