import { z } from 'zod';

export const workerDataSchema = z.object({
  databaseUrl: z.string(),
  profile: z.enum(['full', 'small']),
  seed: z.number().int(),
  anchor: z.date(),
  part: z.number().int(),
  parts: z.number().int().positive(),
});

export type WorkerData = Readonly<z.infer<typeof workerDataSchema>>;
