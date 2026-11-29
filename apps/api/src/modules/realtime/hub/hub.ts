import type { Realtime as RealtimeMessage } from '@messenger/shared/realtime/messages';
import type { ServerEvent, ServerPayload } from '@messenger/shared/schemas/socket';
import type { Server } from 'socket.io';
import type { Gate } from './gate';
import { rooms, type Membership } from './rooms';

/** Connections written to before other work, such as answering a send, gets its turn. */
const SLICE = 200;
const turn = () => new Promise<void>((done) => setImmediate(done));

export interface Hub {
  /** Applies one realtime message to the connections held by this copy. */
  readonly handle: (message: RealtimeMessage) => Promise<void>;
}

export const createHub = (server: Server, gate: Gate, membership: Membership): Hub => {
  const emit = <E extends ServerEvent>(
    room: string,
    event: E,
    payload: ServerPayload<E>,
    except: string[] = [],
  ): void => {
    server.local.to(room).except(except).emit(event, payload);
  };
  /**
   * To a whole chat, in slices. A slice skips whoever left the room since the start, and
   * the caller's queue keeps the chat's events in order meanwhile.
   */
  const emitToChat = async <E extends ServerEvent>(
    chatId: number,
    event: E,
    payload: ServerPayload<E>,
  ): Promise<void> => {
    const room = rooms.chat(chatId);
    const present = () => server.sockets.adapter.rooms.get(room);
    if ((present()?.size ?? 0) <= SLICE) {
      emit(room, event, payload);
      return;
    }
    const ids = [...(present() ?? [])];
    for (let at = 0; at < ids.length; at += SLICE) {
      await turn();
      const now = present();
      const slice = ids.slice(at, at + SLICE).filter((id) => now?.has(id));
      if (slice.length > 0) server.local.to(slice).emit(event, payload);
    }
  };
  return {
    handle: async (message) => {
      switch (message.type) {
        case 'chat': {
          const { chatId, changes } = message;
          await gate.through(chatId, message.epoch, () =>
            emitToChat(chatId, 'changes', { chatId, changes }),
          );
          return;
        }
        case 'hint':
          await gate.through(message.chatId, message.epoch, () =>
            emitToChat(message.chatId, 'sync', { chatId: message.chatId }),
          );
          return;
        case 'typing': {
          const { chatId, userId, username, hiddenFrom } = message;
          await gate.through(chatId, message.epoch, () => {
            const except = [userId, ...hiddenFrom].map((id) => rooms.user(id));
            const typing = { chatId, userId, username, expiresInMs: message.expiresInMs };
            emit(rooms.chat(chatId), 'typing', typing, except);
          });
          return;
        }
        case 'user':
          emit(rooms.user(message.userId), 'sync', {});
          return;
        case 'joined':
          for (const userId of message.userIds) {
            if (await membership.join(userId, message.chatId)) {
              emit(rooms.user(userId), 'sync', { chatId: message.chatId });
            }
          }
          return;
        case 'removed':
          await membership.leave(message.userId, message.chatId);
          return;
        case 'revoked':
          for (const sessionId of message.sessionIds) {
            server.local.in(rooms.session(sessionId)).disconnectSockets(true);
          }
      }
    },
  };
};
