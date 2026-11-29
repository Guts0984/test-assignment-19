import type { Api } from '@messenger/load/infra/api';
import { inBatches } from '@messenger/load/infra/batches';
import { io, type Socket } from 'socket.io-client';
import { z } from 'zod';

export interface Listeners {
  readonly count: number;
  /** How many sockets received the message. */
  readonly copies: (clientMsgId: string) => number;
  /** When the latest of them did. */
  readonly lastAt: (clientMsgId: string) => number | undefined;
  readonly close: () => void;
}

// Only what is measured is checked: parsing everything would time the script itself.
const payload = z.object({
  changes: z.array(z.object({ message: z.object({ clientMsgId: z.string() }).optional() })),
});

/** One socket per signed-in member, ready once the server joined it to its rooms. */
export const openListeners = async (base: string, people: readonly Api[]): Promise<Listeners> => {
  const seen = new Map<string, { sockets: Set<number>; lastAt: number }>();
  const record = (socket: number, raw: unknown) => {
    const parsed = payload.safeParse(raw);
    if (!parsed.success) return;
    for (const { message } of parsed.data.changes) {
      if (!message) continue;
      const entry = seen.get(message.clientMsgId) ?? { sockets: new Set<number>(), lastAt: 0 };
      if (entry.sockets.has(socket)) continue;
      entry.sockets.add(socket);
      entry.lastAt = performance.now();
      seen.set(message.clientMsgId, entry);
    }
  };
  const open = (api: Api, index: number) =>
    new Promise<Socket>((resolve, reject) => {
      const socket = io(base, {
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
        auth: { token: api.token() },
      });
      socket.on('changes', (raw: unknown) => {
        record(index, raw);
      });
      socket.once('sync', () => {
        resolve(socket);
      });
      socket.once('connect_error', reject);
    });
  const numbered = people.map((api, index) => ({ api, index }));
  const sockets = await inBatches(numbered, 100, ({ api, index }) => open(api, index));
  return {
    count: sockets.length,
    copies: (id) => seen.get(id)?.sockets.size ?? 0,
    lastAt: (id) => seen.get(id)?.lastAt,
    close: () => {
      for (const socket of sockets) socket.close();
    },
  };
};
