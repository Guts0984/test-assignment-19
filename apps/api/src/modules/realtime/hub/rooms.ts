import type { Db } from '@messenger/db/client';
import type { Server, Socket } from 'socket.io';
import type { KeyedQueue } from '../domain/keyed-queue';

export const rooms = {
  user: (userId: number) => `user:${userId}`,
  session: (sessionId: number) => `session:${sessionId}`,
  chat: (chatId: number) => `chat:${chatId}`,
};

export interface SocketData {
  readonly userId: number;
  readonly sessionId: number;
}

export const dataOf = (socket: Socket): SocketData => socket.data as SocketData;

export interface Membership {
  /** Joins the rooms of all chats the connection's user belongs to. */
  readonly connect: (socket: Socket) => Promise<void>;
  /** Joins one chat if the user is a member now; false otherwise. */
  readonly join: (userId: number, chatId: number) => Promise<boolean>;
  readonly leave: (userId: number, chatId: number) => Promise<void>;
}

/**
 * Room membership of this copy's connections. Every change for a user runs in that
 * user's queue and reads Postgres inside it, so a join can never overtake a removal.
 */
export const createMembership = (server: Server, db: Db, queue: KeyedQueue): Membership => {
  const locally = <T>(userId: number, task: () => Promise<T>) => queue(`user:${userId}`, task);
  return {
    connect: (socket) => {
      const { userId } = dataOf(socket);
      return locally(userId, async () => {
        const members = await db.membership.findMany({
          where: { userId, removedAt: null },
          select: { chatId: true },
        });
        await socket.join(members.map((member) => rooms.chat(Number(member.chatId))));
      });
    },
    join: (userId, chatId) =>
      locally(userId, async () => {
        const member = await db.membership.findUnique({
          where: { chatId_userId: { chatId, userId } },
        });
        if (!member || member.removedAt) return false;
        server.local.in(rooms.user(userId)).socketsJoin(rooms.chat(chatId));
        return true;
      }),
    leave: (userId, chatId) =>
      locally(userId, () => {
        server.local.in(rooms.user(userId)).socketsLeave(rooms.chat(chatId));
        return Promise.resolve();
      }),
  };
};
