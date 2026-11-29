import { canWrite } from '@messenger/shared/permissions/chat';
import { clientEvents, type Ack, type ClientEvent } from '@messenger/shared/schemas/socket';
import type { Socket } from 'socket.io';
import type { z } from 'zod';
import { apiError } from '../../../common/api-error';
import { mapError } from '../../../common/error-mapping';
import { blocksBetween, peerOf, requireMember } from '../../core/access';
import type { Deps } from '../../core/deps';
import { markDelivered } from '../../reads/delivery';
import type { Broadcaster } from './publisher';
import { dataOf, type Membership } from './rooms';
import { createThrottle } from './throttle';
import type { Watchers } from './watchers';

export interface EventDeps {
  readonly deps: Deps;
  readonly membership: Membership;
  readonly watchers: Watchers;
  readonly broadcast: Broadcaster;
}

type Input<E extends ClientEvent> = z.infer<(typeof clientEvents)[E]>;
type Handlers = {
  readonly [E in ClientEvent]: (socket: Socket, input: Input<E>) => Promise<object>;
};

const createHandlers = ({ deps, membership, watchers, broadcast }: EventDeps): Handlers => {
  const typingThrottle = createThrottle(1, deps.env.TYPING_THROTTLE_MS);
  return {
    typing: async (socket, { chatId }) => {
      const userId = BigInt(dataOf(socket).userId);
      const { chat, member } = await requireMember(deps.db, chatId, userId);
      const blocks = await blocksBetween(deps.db, userId, peerOf(chat, userId));
      const allowed = canWrite({
        banned: false,
        isMember: member.removedAt === null,
        chatType: chat.type as 'direct' | 'group',
        ...blocks,
      });
      if (!allowed.ok) throw apiError(allowed.error);
      if (!typingThrottle(`${socket.id}:${chatId}`, performance.now())) return {};
      const user = await deps.db.user.findUniqueOrThrow({ where: { id: userId } });
      const blocked = await deps.db.block.findMany({ where: { blockerId: userId, active: true } });
      broadcast.send({
        type: 'typing',
        chatId,
        epoch: Number(chat.membershipEpoch),
        userId: Number(userId),
        username: user.username,
        hiddenFrom: blocked.map((block) => Number(block.blockedId)),
        expiresInMs: deps.env.TYPING_TTL_MS,
      });
      return {};
    },
    delivered: async (socket, { chatId, seq }) => {
      await markDelivered(deps, BigInt(dataOf(socket).userId), chatId, seq);
      return {};
    },
    'chat.subscribe': async (socket, { chatId }) => {
      if (!(await membership.join(dataOf(socket).userId, chatId))) {
        throw apiError('CHAT_NOT_FOUND');
      }
      return {};
    },
    'presence.watch': async (socket, { userIds }) => ({
      presence: await watchers.watch(socket, userIds),
    }),
  };
};

/** Events per second one connection may send, whatever they are. */
const EVENT_BUDGET = 30;

/**
 * Registers every client event: rate limited per connection, validated, and answered
 * with the shared error shape.
 */
export const createEventBinder = (events: EventDeps) => {
  const handlers = createHandlers(events);
  const budget = createThrottle(EVENT_BUDGET, 1000);
  return (socket: Socket): void => {
    for (const event of Object.keys(clientEvents) as ClientEvent[]) {
      socket.on(event, (payload: unknown, ack: unknown) => {
        const run = async (): Promise<Ack> => {
          if (!budget(socket.id, performance.now())) throw apiError('RATE_LIMITED');
          const input = clientEvents[event].safeParse(payload);
          if (!input.success) throw apiError('VALIDATION_FAILED');
          const handle = handlers[event] as (s: Socket, i: unknown) => Promise<object>;
          return { ok: true, ...(await handle(socket, input.data)) };
        };
        void run()
          .catch((error: unknown): Ack => ({ ok: false, ...mapError(error).body }))
          .then((reply) => {
            if (typeof ack === 'function') (ack as (value: Ack) => void)(reply);
          });
      });
    }
  };
};
