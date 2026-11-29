import { z } from 'zod';

const id = z.number().int().positive();
const seq = z.number().int().nonnegative();
const instant = z.iso.datetime();

export const attachmentSchema = z.object({
  fileId: id,
  name: z.string(),
  mime: z.string(),
  size: z.number().int().positive(),
  kind: z.enum(['image', 'file']),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  hasThumbnail: z.boolean(),
});

export const linkPreviewSchema = z.object({
  url: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  hasImage: z.boolean(),
});

export const replyPreviewSchema = z.object({
  seq,
  senderId: id.nullable(),
  senderName: z.string().nullable(),
  /** Null when the quoted message is deleted or not visible to the viewer. */
  snippet: z.string().nullable(),
});

export const messageSchema = z.object({
  id,
  chatId: id,
  seq,
  senderId: id,
  senderName: z.string(),
  clientMsgId: z.uuid(),
  text: z.string().nullable(),
  state: z.enum(['active', 'edited', 'deleted']),
  /** Edit concurrency: changes on edit and delete only. */
  version: z.number().int().positive(),
  /** Merge order: changes with every visible change of the message. */
  rev: z.number().int().positive(),
  createdAt: instant,
  editedAt: instant.nullable(),
  replyTo: replyPreviewSchema.nullable(),
  forwardedFrom: z.object({ userId: id, username: z.string() }).nullable(),
  attachments: z.array(attachmentSchema),
  reactions: z.record(z.string(), z.number().int().positive()),
  mentions: z.array(id),
  linkPreview: linkPreviewSchema.nullable(),
});

export const chatSchema = z.object({
  id,
  rev: z.number().int().positive(),
  type: z.enum(['direct', 'group']),
  title: z.string().nullable(),
  peer: z.object({ userId: id, username: z.string() }).nullable(),
  photoFileId: id.nullable(),
  historyVisible: z.boolean(),
  slowModeSeconds: z.number().int().nonnegative(),
  memberCount: z.number().int().nonnegative(),
  lastSeq: seq,
  pinnedSeqs: z.array(seq),
});

/** The viewer's own membership. Its `rev` survives leaving and rejoining. */
export const selfSchema = z.object({
  chatId: id,
  rev: z.number().int().positive(),
  role: z.enum(['owner', 'admin', 'member']),
  mutedForever: z.boolean(),
  mutedUntil: instant.nullable(),
  historyFromSeq: seq,
  /** The chat's last seq when this membership period began. */
  joinedSeq: seq,
});

export type Attachment = Readonly<z.infer<typeof attachmentSchema>>;
export type ReplyPreview = Readonly<z.infer<typeof replyPreviewSchema>>;
export type Message = Readonly<z.infer<typeof messageSchema>>;
export type Chat = Readonly<z.infer<typeof chatSchema>>;
export type Self = Readonly<z.infer<typeof selfSchema>>;
