import { z } from 'zod';
import { changeSchema } from './changes';
import type { ErrorBody } from './error';

const id = z.number().int().positive();

/** What a client may send. Every writing action goes through REST instead. */
export const clientEvents = {
  typing: z.strictObject({ chatId: id }),
  delivered: z.strictObject({ chatId: id, seq: id }),
  'chat.subscribe': z.strictObject({ chatId: id }),
  'presence.watch': z.strictObject({ userIds: z.array(id).max(200) }),
} as const;
export type ClientEvent = keyof typeof clientEvents;

export const presenceSchema = z.object({
  userId: id,
  online: z.boolean(),
  /** Null while online, when hidden by the user, or when they blocked the watcher. */
  lastSeenAt: z.iso.datetime().nullable(),
});

/** What the server sends. */
export const serverEvents = {
  /** Changes to apply through the shared merge function. */
  changes: z.object({ chatId: id, changes: z.array(changeSchema) }),
  /** Something changed that the device should fetch through sync. */
  sync: z.object({ chatId: id.optional() }),
  typing: z.object({
    chatId: id,
    userId: id,
    username: z.string(),
    expiresInMs: z.number().int().positive(),
  }),
  presence: presenceSchema,
} as const;
export type ServerEvent = keyof typeof serverEvents;
export type ServerPayload<E extends ServerEvent> = Readonly<z.infer<(typeof serverEvents)[E]>>;
export type Presence = Readonly<z.infer<typeof presenceSchema>>;

export type Ack<T extends object = object> =
  ({ readonly ok: true } & T) | ({ readonly ok: false } & ErrorBody);
