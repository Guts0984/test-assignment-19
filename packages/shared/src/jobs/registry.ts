import { z } from 'zod';

const id = z.number().int().positive();

/** Every background job type with the schema of its outbox payload. */
export const JOB_PAYLOADS = {
  /** Realtime redelivery and push planning for a new message. */
  messageFanout: z.object({ chatId: id, seq: id }),
  linkPreview: z.object({ chatId: id, seq: id, version: id }),
  imagePreview: z.object({ fileId: id }),
  /** Removes stored objects that no file refers to any more. */
  fileDelete: z.object({ keys: z.array(z.string()).min(1) }),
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
