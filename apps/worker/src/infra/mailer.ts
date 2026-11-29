import { createTransport } from 'nodemailer';
import type { Env } from '../config/env.schema';

export interface Mail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  /** The same job always sends the same id. */
  readonly messageId: string;
}

export interface Mailer {
  readonly send: (mail: Mail) => Promise<void>;
  readonly close: () => void;
}

export const createMailer = (env: Env): Mailer => {
  const transport = createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: false,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10_000,
  });
  return {
    send: async (mail) => {
      await transport.sendMail({ from: env.MAIL_FROM, ...mail });
    },
    close: () => {
      transport.close();
    },
  };
};
