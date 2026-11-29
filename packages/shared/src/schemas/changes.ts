import { z } from 'zod';
import { chatSchema, messageSchema, selfSchema } from './entities';

const id = z.number().int().positive();
const seq = z.number().int().nonnegative();

export const changeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('chat'), chat: chatSchema }),
  z.object({ type: z.literal('self'), self: selfSchema }),
  z.object({ type: z.literal('chatRemoved'), chatId: id, rev: z.number().int().positive() }),
  z.object({ type: z.literal('message'), message: messageSchema }),
  z.object({ type: z.literal('messageHidden'), chatId: id, seq }),
  z.object({
    type: z.literal('myReaction'),
    chatId: id,
    seq,
    emoji: z.string().nullable(),
    rev: z.number().int().positive(),
  }),
  /**
   * The viewer's unread count as of `upToSeq`. `at` is a feed position read before the
   * count was computed, so a higher `at` is never older.
   */
  z.object({
    type: z.literal('unread'),
    chatId: id,
    count: z.number().int().nonnegative(),
    upToSeq: seq,
    readUpTo: seq,
    at: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('read'), chatId: id, userId: id, readUpTo: seq }),
  z.object({
    type: z.literal('delivery'),
    chatId: id,
    topSeq: seq,
    topUserId: id,
    secondSeq: seq,
  }),
  z.object({
    type: z.literal('settings'),
    hideLastSeen: z.boolean(),
    rev: z.number().int().positive(),
  }),
  z.object({
    type: z.literal('block'),
    userId: id,
    blocked: z.boolean(),
    rev: z.number().int().positive(),
  }),
]);

export type Change = Readonly<z.infer<typeof changeSchema>>;
export type ChangeOf<T extends Change['type']> = Extract<Change, { type: T }>;

/** With `reset`, the device must drop its cache and load the bootstrap snapshot again. */
export const syncPageSchema = z.object({
  reset: z.boolean(),
  changes: z.array(changeSchema),
  cursor: z.number().int().nonnegative(),
  hasMore: z.boolean(),
});

export type SyncPage = Readonly<z.infer<typeof syncPageSchema>>;
