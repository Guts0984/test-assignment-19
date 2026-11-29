import { afterEach } from 'vitest';
import { connectSocket, type TestSocket } from './socket';
import type { Stack } from './stack';
import type { Device } from './users';

/** Opens sockets that close after each test. A socket is ready once it was told to sync. */
export const useSockets = (stack: () => Stack) => {
  const open: TestSocket[] = [];
  afterEach(() => {
    for (const socket of open.splice(0)) socket.close();
  });
  return async (device: Device, copy = 0): Promise<TestSocket> => {
    const url = stack().copies[copy % stack().copies.length]?.url ?? '';
    const socket = await connectSocket({ url, token: device.token });
    open.push(socket);
    await socket.waitFor(() => socket.of('sync').length > 0, 'the socket to join its rooms');
    return socket;
  };
};
