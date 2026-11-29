import { done, type Handler } from '../runner/handler';
import { renderEmail } from './domain/templates';

/**
 * SMTP has no idempotency key: a worker killed between the server accepting the mail
 * and the job being recorded sends it again, with the same Message-ID.
 */
export const email: Handler<'email'> = {
  run: async ({ mailer }, mail, { jobId, progress }) => {
    await mailer.send({
      to: mail.to,
      ...renderEmail(mail),
      messageId: `<job-${jobId}@messenger.local>`,
    });
    // Sign-in links are secrets: they do not stay in the finished job.
    if ('url' in mail) await progress({ ...mail, url: '' });
    return done;
  },
};
