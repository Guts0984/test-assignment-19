import { z } from 'zod';
import { changeSchema } from '../schemas/changes';

const id = z.number().int().positive();
const epoch = z.number().int().nonnegative();

/** Name of the server-to-server event carried by the Socket.IO Redis adapter. */
export const REALTIME_EVENT = 'realtime';

/**
 * What api copies (and the worker) tell every api copy. Chat events carry the chat's
 * membership epoch, so a copy can drop removed members before delivering.
 */
export const realtimeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('chat'), chatId: id, epoch, changes: z.array(changeSchema) }),
  z.object({ type: z.literal('hint'), chatId: id, epoch }),
  z.object({
    type: z.literal('typing'),
    chatId: id,
    epoch,
    userId: id,
    username: z.string(),
    hiddenFrom: z.array(id),
    expiresInMs: z.number().int().positive(),
  }),
  z.object({ type: z.literal('user'), userId: id }),
  z.object({ type: z.literal('joined'), chatId: id, userIds: z.array(id) }),
  z.object({ type: z.literal('removed'), chatId: id, userId: id, epoch }),
  z.object({ type: z.literal('revoked'), sessionIds: z.array(id) }),
]);

export type Realtime = Readonly<z.infer<typeof realtimeSchema>>;

/** Redis key marking that an api copy has delivered a message to connected devices. */
export const deliveredKey = (chatId: number, seq: number): string => `emitted:${chatId}:${seq}`;
