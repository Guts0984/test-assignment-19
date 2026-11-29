import { z } from 'zod';
import { isBlank, REACTIONS } from '../../messages/text';
import { changeSchema } from '../changes';
import { messageSchema } from '../entities';
import { idParam, idSchema, MAX_INT32, storableText } from './common';

/** Hard ceiling; the configured limit is checked by the server. */
const text = storableText(20_000)
  .transform((value) => value.trim())
  .refine((value) => !isBlank(value), { error: 'the message is empty' });

const distinct = (ids: readonly number[]) => new Set(ids).size === ids.length;

export const sendMessageSchema = z
  .strictObject({
    clientMsgId: z.uuid().transform((id) => id.toLowerCase()),
    text: text.optional(),
    replyToSeq: idSchema.optional(),
    forwardFrom: z.strictObject({ chatId: idSchema, seq: idSchema }).optional(),
    attachmentIds: z.array(idSchema).min(1).max(100).refine(distinct, 'repeated file').optional(),
  })
  .refine((m) => m.forwardFrom || m.text !== undefined || m.attachmentIds, {
    path: ['text'],
    error: 'the message is empty',
  })
  .refine((m) => !m.forwardFrom || (m.text === undefined && !m.attachmentIds && !m.replyToSeq), {
    path: ['forwardFrom'],
    error: 'a forwarded message cannot carry anything else',
  });

export const editMessageSchema = z.strictObject({ text, version: idSchema.max(MAX_INT32) });
export const reactionSchema = z.strictObject({ emoji: z.enum(REACTIONS) });
export const deleteQuerySchema = z.strictObject({ scope: z.enum(['me', 'everyone']) });
export const chatParamSchema = z.strictObject({ chatId: idParam });
export const messageParamSchema = z.strictObject({ chatId: idParam, seq: idParam });

export const historyQuerySchema = z
  .strictObject({
    before: idParam.optional(),
    after: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    around: idParam.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((q) => [q.before, q.after, q.around].filter((v) => v !== undefined).length <= 1, {
    path: ['before'],
    error: 'use one of before, after and around',
  });

export const historySchema = z.object({
  messages: z.array(messageSchema),
  myReactions: z.array(z.object({ seq: idSchema, emoji: z.string(), rev: idSchema })),
  hasMoreBefore: z.boolean(),
  hasMoreAfter: z.boolean(),
});

export const sentSchema = z.object({ message: messageSchema });
export const readSchema = z.strictObject({ seq: idSchema });
export const readResultSchema = z.object({
  readUpTo: z.number().int().nonnegative(),
  unread: z.number().int().nonnegative(),
});
export const readersSchema = z.object({
  readers: z.array(z.object({ userId: idSchema, username: z.string() })),
});

export const searchRequestSchema = z.strictObject({
  q: storableText(200).refine((value) => /[\p{L}\p{N}]/u.test(value), {
    error: 'enter a word to search for',
  }),
  chatId: idParam.optional(),
  /** The `nextCursor` of the previous page. */
  cursor: z
    .string()
    .regex(/^\d{1,15}_\d{1,15}$/)
    // The first part is a time: nothing after the year 9999 can be stored.
    .refine((cursor) => Number(cursor.split('_')[0]) <= 253_402_300_799_999, {
      error: 'not a cursor of this search',
    })
    .optional(),
});
export const searchResultSchema = z.object({
  hits: z.array(z.object({ message: messageSchema, chatTitle: z.string() })),
  nextCursor: z.string().nullable(),
});

export const syncQuerySchema = z.strictObject({
  cursor: z
    .string()
    .regex(/^(0|[1-9]\d{0,14})$/, 'a whole number')
    .transform(Number),
});
export const bootstrapSchema = z.object({
  cursor: z.number().int().nonnegative(),
  changes: z.array(changeSchema),
});

export type SendMessage = Readonly<z.infer<typeof sendMessageSchema>>;
export type History = Readonly<z.infer<typeof historySchema>>;
export type SearchResult = Readonly<z.infer<typeof searchResultSchema>>;
export type Bootstrap = Readonly<z.infer<typeof bootstrapSchema>>;
