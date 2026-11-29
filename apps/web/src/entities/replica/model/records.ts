import { changeSchema } from '@messenger/shared/schemas/changes';
import { chatSchema, messageSchema, selfSchema } from '@messenger/shared/schemas/entities';
import { z } from 'zod';

const seq = z.number().int().nonnegative();

/** A chat as stored on the device; its messages are stored one per record. */
export const slotRecordSchema = z.object({
  chat: chatSchema.nullable(),
  self: selfSchema.nullable(),
  removedRev: seq,
  lastSeq: seq,
  windowStart: seq.nullable(),
  hidden: z.record(z.string(), z.literal(true)),
  myReactions: z.record(z.string(), z.object({ emoji: z.string().nullable(), rev: seq })),
  readers: z.record(z.string(), seq),
  delivery: z.object({ topSeq: seq, topUserId: seq, secondSeq: seq }).nullable(),
  unread: z.object({ count: seq, upToSeq: seq, readUpTo: seq, at: seq }).nullable(),
});

export const storedMessageSchema = messageSchema;
export const blocksSchema = z.record(z.string(), z.object({ blocked: z.boolean(), rev: seq }));
export const settingsSchema = z.object({ hideLastSeen: z.boolean(), rev: seq }).nullable();
export const cursorSchema = seq;
export { changeSchema };
