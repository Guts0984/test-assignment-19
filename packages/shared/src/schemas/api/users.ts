import { z } from 'zod';
import { idParam, idSchema, instantSchema } from './common';

export const userSearchSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .toLowerCase()
    .transform((value) => value.replace(/^@/, ''))
    .pipe(z.string().regex(/^[a-z0-9_]{1,32}$/, 'letters, digits or underscores')),
});

export const userSummarySchema = z.object({ id: idSchema, username: z.string() });
export const userListSchema = z.object({ users: z.array(userSummarySchema) });

export const profileSchema = userSummarySchema.extend({
  /** Null when hidden by the user, or when they blocked the viewer. */
  lastSeenAt: instantSchema.nullable(),
});

export const updateMeSchema = z.strictObject({ hideLastSeen: z.boolean() });
export const userParamSchema = z.strictObject({ userId: idParam });

export const blockListSchema = z.object({ blocked: z.array(userSummarySchema) });

export const moderatedUserSchema = userSummarySchema.extend({
  isModerator: z.boolean(),
  bannedAt: instantSchema.nullable(),
});
export const moderatedUserListSchema = z.object({ users: z.array(moderatedUserSchema) });

export const healthSchema = z.object({
  status: z.literal('ok'),
  instance: z.string(),
  /** Sending and syncing work without Redis, so it does not make a copy unhealthy. */
  redis: z.enum(['up', 'down']),
});

export type UserSummary = Readonly<z.infer<typeof userSummarySchema>>;
export type Profile = Readonly<z.infer<typeof profileSchema>>;
export type ModeratedUser = Readonly<z.infer<typeof moderatedUserSchema>>;
