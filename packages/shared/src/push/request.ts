import { z } from 'zod';

/** The body of a push, as the worker sends it and the push service accepts it. */
export const pushRequestSchema = z.strictObject({
  token: z.string().min(1).max(300),
  /** Repeating a key never shows a second push. */
  idempotencyKey: z.string().min(1).max(200),
  chatId: z.number().int().positive(),
  text: z.string().min(1).max(500),
  count: z.number().int().positive(),
});

export type PushRequest = Readonly<z.infer<typeof pushRequestSchema>>;
