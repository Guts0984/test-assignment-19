import type { Change } from '@messenger/shared/schemas/changes';
import type { Message } from '@messenger/shared/schemas/entities';
import {
  serverEvents,
  type Ack,
  type ServerEvent,
  type ServerPayload,
} from '@messenger/shared/schemas/socket';
import { io, type Socket } from 'socket.io-client';
import { poll } from './poll';

export interface Received {
  readonly event: ServerEvent;
  readonly payload: unknown;
  readonly at: number;
}

export interface TestSocket {
  readonly received: Received[];
  readonly of: <E extends ServerEvent>(event: E) => ServerPayload<E>[];
  /** Every message that arrived as a live change, in arrival order. */
  readonly messages: () => Message[];
  readonly changes: () => Change[];
  readonly emit: (event: string, payload: unknown) => Promise<Ack<Record<string, unknown>>>;
  readonly connected: () => boolean;
  readonly waitFor: <T>(check: () => T | undefined | false, what: string) => Promise<T>;
  /** Cuts the network without a goodbye. */
  readonly drop: () => void;
  readonly close: () => void;
  readonly raw: Socket;
}

export interface SocketOptions {
  readonly url: string;
  readonly token?: unknown;
  readonly headers?: Record<string, string>;
  readonly ip?: string;
  readonly transports?: string[];
}

const wrap = (socket: Socket): TestSocket => {
  const received: Received[] = [];
  socket.onAny((event: ServerEvent, payload: unknown) => {
    received.push({ event, payload, at: performance.now() });
  });
  const of = <E extends ServerEvent>(event: E) =>
    received
      .filter((r) => r.event === event)
      .map((r) => serverEvents[event].parse(r.payload) as ServerPayload<E>);
  const changes = () => of('changes').flatMap((p) => p.changes);
  return {
    received,
    of,
    changes,
    messages: () => changes().flatMap((c) => (c.type === 'message' ? [c.message] : [])),
    emit: (event, payload) =>
      socket.timeout(5000).emitWithAck(event, payload) as Promise<Ack<Record<string, unknown>>>,
    connected: () => socket.connected,
    waitFor: (check, what) => poll(check, what),
    drop: () => {
      socket.io.engine.transport.close();
    },
    close: () => {
      socket.close();
    },
    raw: socket,
  };
};

/** A real Socket.IO client. Rejects with the server's error code if refused. */
export const connectSocket = (options: SocketOptions): Promise<TestSocket> => {
  const socket = io(options.url, {
    auth: options.token === undefined ? {} : { token: options.token },
    transports: options.transports ?? ['websocket'],
    reconnection: false,
    forceNew: true,
    timeout: 5000,
    ...(options.headers ? { extraHeaders: options.headers } : {}),
    ...(options.ip ? ({ localAddress: options.ip } as object) : {}),
  });
  const wrapped = wrap(socket);
  return new Promise((done, fail) => {
    socket.once('connect', () => {
      done(wrapped);
    });
    socket.once('connect_error', (error: Error) => {
      socket.close();
      fail(error);
    });
  });
};
