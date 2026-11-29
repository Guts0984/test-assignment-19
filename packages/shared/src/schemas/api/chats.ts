import { z } from 'zod';
import { isBlank } from '../../messages/text';
import { chatSchema, messageSchema, selfSchema } from '../entities';
import { idParam, idSchema, instantSchema, storableText } from './common';

const title = storableText(100)
  .transform((value) => value.trim())
  .refine((value) => !isBlank(value), { error: 'enter a name' });
const userIds = z
  .array(idSchema)
  .max(200)
  .refine((ids) => new Set(ids).size === ids.length, 'repeated user');

export const createDirectSchema = z.strictObject({ userId: idSchema });
export const createGroupSchema = z.strictObject({
  /** Client-generated; a retry returns the group already created. */
  requestId: z.uuid(),
  title,
  memberIds: userIds.default([]),
  historyVisible: z.boolean().default(false),
});
export const updateChatSchema = z
  .strictObject({
    title: title.optional(),
    historyVisible: z.boolean().optional(),
    slowModeSeconds: z.number().int().min(0).max(86_400).optional(),
    photoFileId: idSchema.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { error: 'nothing to change' });
export const muteSchema = z.strictObject({ duration: z.enum(['short', 'forever']) });
export const addMembersSchema = z.strictObject({ userIds: userIds.min(1) });
export const roleSchema = z.strictObject({ role: z.enum(['admin', 'member']) });
export const transferSchema = z.strictObject({ userId: idSchema });
export const memberParamSchema = z.strictObject({ chatId: idParam, userId: idParam });
export const pinParamSchema = z.strictObject({ chatId: idParam, seq: idParam });

export const chatViewSchema = z.object({
  chat: chatSchema,
  self: selfSchema,
  unread: z.number().int().nonnegative(),
  readUpTo: z.number().int().nonnegative(),
  lastMessage: messageSchema.nullable(),
});
export const chatListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z
    .string()
    .regex(/^\d{1,15}_\d{1,15}$/)
    .optional(),
});
export const chatListSchema = z.object({
  chats: z.array(chatViewSchema),
  totalUnread: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
});

export const membersQuerySchema = z.strictObject({
  after: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  /** Only members whose username starts with this. */
  prefix: z
    .string()
    .toLowerCase()
    .regex(/^[a-z0-9_]{1,32}$/)
    .optional(),
});
export const memberListSchema = z.object({
  members: z.array(
    z.object({ userId: idSchema, username: z.string(), role: selfSchema.shape.role }),
  ),
  nextAfter: z.number().int().nullable(),
});

export const createInviteSchema = z.strictObject({
  maxUses: z.number().int().min(1).max(100_000),
  expiresAt: instantSchema,
});
export const inviteSchema = z.object({
  id: idSchema,
  maxUses: z.number().int(),
  uses: z.number().int(),
  expiresAt: instantSchema,
  revoked: z.boolean(),
});
export const createdInviteSchema = inviteSchema.extend({ token: z.string(), url: z.string() });
export const inviteListSchema = z.object({ invites: z.array(inviteSchema) });
export const inviteParamSchema = z.strictObject({ chatId: idParam, inviteId: idParam });
export const inviteTokenParamSchema = z.strictObject({ token: z.string().min(1).max(100) });
export const invitePreviewSchema = z.object({
  chatId: idSchema,
  title: z.string(),
  memberCount: z.number().int(),
  alreadyMember: z.boolean(),
});

export type ChatView = Readonly<z.infer<typeof chatViewSchema>>;
export type ChatList = Readonly<z.infer<typeof chatListSchema>>;
export type CreatedInvite = Readonly<z.infer<typeof createdInviteSchema>>;
