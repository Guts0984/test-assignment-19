import { z } from 'zod';

const id = z.number().int().positive();

/** Every background job type with the schema of its outbox payload. */
export const JOB_PAYLOADS = {
  /** Realtime redelivery and push planning for a new message. */
  messageFanout: z.object({
    chatId: id,
    seq: id,
    /** Checkpoint: devices up to this session id are already planned. */
    afterSession: id.optional(),
  }),
  /** Sends one grouped push when its window closes. */
  pushSend: z.object({ batchId: id }),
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

/** Which queue runs each job: a flood on one queue does not delay the others. */
export const JOB_QUEUES: Readonly<Record<JobType, QueueName>> = {
  messageFanout: 'fanout',
  pushSend: 'push',
  linkPreview: 'preview',
  imagePreview: 'preview',
  fileDelete: 'files',
  email: 'email',
};
export const QUEUES = ['fanout', 'push', 'preview', 'files', 'email'] as const;
export type QueueName = (typeof QUEUES)[number];
export type JobPayload<T extends JobType> = Readonly<z.infer<(typeof JOB_PAYLOADS)[T]>>;
