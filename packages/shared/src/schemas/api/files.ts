import { z } from 'zod';
import { idParam, idSchema, instantSchema, storableText } from './common';

export const uploadQuerySchema = z.strictObject({
  name: storableText(300).default('file'),
  purpose: z.enum(['attachment', 'chatPhoto']).default('attachment'),
});
export const uploadedSchema = z.object({
  fileId: idSchema,
  name: z.string(),
  mime: z.string(),
  size: z.number().int().positive(),
  kind: z.enum(['image', 'file']),
});
export const fileParamSchema = z.strictObject({ fileId: idParam });
export const linkRequestSchema = z.strictObject({
  variant: z.enum(['original', 'thumbnail']).default('original'),
});
export const fileLinkSchema = z.object({ url: z.string(), expiresAt: instantSchema });
export const downloadQuerySchema = z.strictObject({
  v: z.enum(['original', 'thumbnail']),
  u: idParam,
  s: idParam,
  e: idParam,
  sig: z.string().min(1).max(100),
});

export const createReportSchema = z
  .strictObject({
    userId: idSchema.optional(),
    chatId: idSchema.optional(),
    seq: idSchema.optional(),
    reason: storableText(1000)
      .transform((value) => value.trim())
      .pipe(z.string().min(1, 'describe the problem')),
  })
  .refine((r) => (r.chatId === undefined) === (r.seq === undefined), {
    path: ['seq'],
    error: 'a message is identified by chat and seq',
  })
  .refine((r) => r.seq !== undefined || r.userId !== undefined, {
    path: ['userId'],
    error: 'report a user or a message',
  });
export const reportQuerySchema = z.strictObject({
  status: z.enum(['open', 'resolved']).default('open'),
});
export const reportParamSchema = z.strictObject({ reportId: idParam });
const person = z.object({ id: idSchema, username: z.string() });
export const reportListSchema = z.object({
  reports: z.array(
    z.object({
      id: idSchema,
      reason: z.string(),
      status: z.enum(['open', 'resolved']),
      createdAt: instantSchema,
      reporter: person,
      target: person.extend({ banned: z.boolean() }),
      /** Only the reported message, as it is now: erased content stays erased. */
      message: z
        .object({
          chatId: idSchema,
          seq: idSchema,
          state: z.enum(['active', 'edited', 'deleted']),
          text: z.string().nullable(),
          attachments: z.array(z.string()),
        })
        .nullable(),
    }),
  ),
});

export type Uploaded = Readonly<z.infer<typeof uploadedSchema>>;
export type ReportList = Readonly<z.infer<typeof reportListSchema>>;
