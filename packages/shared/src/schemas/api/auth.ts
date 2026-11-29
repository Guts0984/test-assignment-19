import { z } from 'zod';
import { idSchema, instantSchema, storableText } from './common';

const RESERVED = new Set([
  'admin',
  'administrator',
  'all',
  'api',
  'everyone',
  'here',
  'me',
  'moderator',
  'null',
  'root',
  'search',
  'support',
  'system',
  'undefined',
]);

export const USERNAME_PATTERN = /^[a-z0-9_]{3,32}$/;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('enter a valid email address').max(254));
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(USERNAME_PATTERN, '3 to 32 letters, digits or underscores')
  .refine((name) => !RESERVED.has(name), { error: 'this username is reserved' });
export const passwordSchema = storableText(128).min(10, 'at least 10 characters');
const tokenSchema = z.string().min(20).max(200);

export const registerSchema = z.strictObject({
  email: emailSchema,
  username: usernameSchema,
  password: passwordSchema,
});
export const confirmSchema = z.strictObject({ token: tokenSchema });
export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1, 'enter your password').max(128),
});
export const resetRequestSchema = z.strictObject({ email: emailSchema });
export const resetConfirmSchema = z.strictObject({ token: tokenSchema, password: passwordSchema });

export const acceptedSchema = z.object({ status: z.literal('check_email') });

export const meSchema = z.object({
  id: idSchema,
  username: z.string(),
  email: z.string(),
  isModerator: z.boolean(),
  hideLastSeen: z.boolean(),
});

export const sessionSchema = z.object({
  accessToken: z.string(),
  expiresInSeconds: z.number().int().positive(),
  sessionId: idSchema,
  user: meSchema,
});

export const deviceSchema = z.object({
  id: idSchema,
  userAgent: z.string(),
  ip: z.string(),
  createdAt: instantSchema,
  lastActiveAt: instantSchema,
  current: z.boolean(),
  hasPushToken: z.boolean(),
});
export const deviceListSchema = z.object({ devices: z.array(deviceSchema) });
export const pushTokenSchema = z.strictObject({ token: z.string().min(1).max(300) });

export type Me = Readonly<z.infer<typeof meSchema>>;
export type Session = Readonly<z.infer<typeof sessionSchema>>;
export type Device = Readonly<z.infer<typeof deviceSchema>>;
