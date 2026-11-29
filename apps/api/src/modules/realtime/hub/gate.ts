import type { Db } from '@messenger/db/client';
import type { Server } from 'socket.io';
import type { KeyedQueue } from '../domain/keyed-queue';
import { dataOf, rooms, type Membership } from './rooms';

export interface Gate {
  /**
   * Runs `deliver` after this copy has dropped every member removed up to `epoch`.
   * Deliveries of one chat keep their order.
   */
  readonly through: (
    chatId: number,
    epoch: number,
    deliver: () => void | Promise<void>,
  ) => Promise<void>;
}

/**
 * The last line of defence for removal: even if the removal notice was lost (a Redis
 * outage), an event carrying a newer epoch makes the copy consult Postgres first.
 */
export const createGate = (
  server: Server,
  db: Db,
  membership: Membership,
  queue: KeyedQueue,
): Gate => {
  const seen = new Map<number, number>();
  const evict = async (chatId: number): Promise<void> => {
    const local = await server.local.in(rooms.chat(chatId)).fetchSockets();
    const present = [...new Set(local.map((s) => (s.data as ReturnType<typeof dataOf>).userId))];
    if (present.length === 0) return;
    const members = await db.membership.findMany({
      where: { chatId, userId: { in: present }, removedAt: null },
      select: { userId: true },
    });
    const current = new Set(members.map((member) => Number(member.userId)));
    for (const userId of present.filter((id) => !current.has(id))) {
      await membership.leave(userId, chatId);
    }
  };
  return {
    through: (chatId, epoch, deliver) =>
      queue(`chat:${chatId}`, async () => {
        if (epoch > (seen.get(chatId) ?? -1)) {
          await evict(chatId);
          seen.set(chatId, epoch);
        }
        await deliver();
      }),
  };
};
