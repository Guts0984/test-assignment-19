import { z } from 'zod';

/** Every background job type with the schema of its outbox payload. */
export const JOB_PAYLOADS = {
  email: z.discriminatedUnion('template', [
    z.object({ template: z.literal('confirm'), to: z.email(), url: z.string() }),
    z.object({ template: z.literal('alreadyRegistered'), to: z.email(), url: z.string() }),
    z.object({ template: z.literal('passwordReset'), to: z.email(), url: z.string() }),
    z.object({
      template: z.literal('newSignIn'),
      to: z.email(),
      userAgent: z.string(),
      ip: z.string(),
    }),
  ]),
} as const;

export type JobType = keyof typeof JOB_PAYLOADS;
export type JobPayload<T extends JobType> = Readonly<z.infer<(typeof JOB_PAYLOADS)[T]>>;
