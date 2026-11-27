import { z } from 'zod';
import { ERROR_CODES } from '../errors/codes';

/** The one error shape of every endpoint and socket acknowledgement. */
export const errorSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    /** Per-field messages for forms, keyed by the field path. */
    fields: z.record(z.string(), z.string()).optional(),
    retryAfterSeconds: z.number().int().positive().optional(),
  }),
});

export type ErrorBody = Readonly<z.infer<typeof errorSchema>>;
