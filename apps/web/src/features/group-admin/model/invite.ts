import { z } from 'zod';

export const inviteFormSchema = z.object({
  maxUses: z.coerce
    .number({ error: 'Enter a number' })
    .int('Whole numbers only')
    .min(1, 'At least 1')
    .max(100_000, 'At most 100000'),
  hours: z.coerce
    .number({ error: 'Enter a number' })
    .positive('Must be more than 0')
    .max(8760, 'At most a year'),
});

export const inviteExpiry = (hours: number, now: number): string =>
  new Date(now + hours * 3_600_000).toISOString();
