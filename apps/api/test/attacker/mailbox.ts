import { z } from 'zod';
import type { Stack } from './stack';

const searchSchema = z.object({
  messages: z.array(z.object({ ID: z.string(), Subject: z.string(), MessageID: z.string() })),
});
const messageSchema = z.object({ Text: z.string() });

/** The mail box service of the stack, read through its HTTP API. */
export const mailbox = (stack: Stack) => {
  const base = `http://127.0.0.1:${stack.env['MAILPIT_UI_PORT'] ?? '8025'}/api/v1`;
  return {
    to: async (address: string) => {
      const query = encodeURIComponent(`to:"${address}"`);
      const reply = await fetch(`${base}/search?query=${query}`);
      return searchSchema.parse(await reply.json()).messages;
    },
    text: async (id: string) => {
      const reply = await fetch(`${base}/message/${id}`);
      return messageSchema.parse(await reply.json()).Text;
    },
  };
};
