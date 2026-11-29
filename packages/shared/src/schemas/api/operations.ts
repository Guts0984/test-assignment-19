import { z } from 'zod';
import { idParam, idSchema, instantSchema } from './common';

export const jobListSchema = z.object({
  jobs: z.array(
    z.object({
      id: idSchema,
      type: z.string(),
      attempts: z.number().int(),
      lastError: z.string().nullable(),
      createdAt: instantSchema,
    }),
  ),
  /** Pass as `before` for the next page; null on the last one. */
  nextBefore: idSchema.nullable(),
});
export const jobQuerySchema = z.strictObject({ before: idParam.optional() });
export const jobParamSchema = z.strictObject({ jobId: idParam });

const count = z.number().int().nonnegative();
export const loadSummarySchema = z.object({
  windowMinutes: count,
  /** Messages sent in the last full minute and on average over the window. */
  messagesLastMinute: count,
  messagesPerMinute: z.number().nonnegative(),
  /** From sending to the first acknowledgement by a recipient's device. */
  delivery: z.object({ samples: count, p50Ms: count.nullable(), p95Ms: count.nullable() }),
  pushQueue: z.object({ waiting: count, due: count, failed: count }),
  jobs: z.object({ pending: count, failed: count }),
});

export type JobList = Readonly<z.infer<typeof jobListSchema>>;
export type LoadSummary = Readonly<z.infer<typeof loadSummarySchema>>;
