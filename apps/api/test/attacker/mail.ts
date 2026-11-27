import { JOB_PAYLOADS, type JobPayload } from '@messenger/shared/jobs/registry';
import type { Stack } from './stack';

/** Emails queued for an address, newest last. */
export const queuedEmails = async (stack: Stack, to: string): Promise<JobPayload<'email'>[]> => {
  const jobs = await stack.db.outboxJob.findMany({
    where: { type: 'email' },
    orderBy: { id: 'asc' },
  });
  return jobs.map((job) => JOB_PAYLOADS.email.parse(job.payload)).filter((mail) => mail.to === to);
};

export const tokenFrom = (mail: JobPayload<'email'> | undefined): string => {
  if (!mail || !('url' in mail)) throw new Error('no link email');
  const token = new URL(mail.url).searchParams.get('token');
  if (!token) throw new Error('the email has no token');
  return token;
};
