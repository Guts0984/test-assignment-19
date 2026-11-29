import { createDb } from '@messenger/db/client';
import { createClient } from '../../../../apps/api/test/attacker/client';
import type { Stack } from '../../../../apps/api/test/attacker/stack';
import {
  createAccount,
  signIn,
  type Account,
  type Device,
} from '../../../../apps/api/test/attacker/users';
import { env } from '../config/env';

export const db = createDb({ url: env.DATABASE_URL, poolSize: 3 });

// The account helpers need only these parts of a test stack.
const stack = {
  db,
  clock: { now: () => new Date() },
  client: () => createClient({ base: env.APP_PUBLIC_URL }),
} as unknown as Stack;

/** A person nobody else has used: every scenario starts clean. */
export const person = (moderator = false): Promise<Account> =>
  createAccount(stack, { isModerator: moderator });

/** A second device without a screen, for setting a scene through the API. */
export const apiDevice = (account: Account): Promise<Device> => signIn(stack, account);

interface ShownPush {
  readonly token: string;
  readonly chatId: number;
  readonly text: string;
}

/** What the push service has shown for one chat. */
export const pushesFor = async (chatId: number): Promise<ShownPush[]> => {
  const reply = await fetch(`http://127.0.0.1:${env.PUSH_STUB_PORT}/admin`, {
    headers: { authorization: `Bearer ${env.PUSH_STUB_ADMIN_TOKEN}` },
  });
  const { pushes } = (await reply.json()) as { pushes: ShownPush[] };
  return pushes.filter((push) => push.chatId === chatId);
};

/** The link of the newest mail to an address, read from the mail box. */
export const mailLink = async (to: string): Promise<string> => {
  const box = `http://127.0.0.1:${env.MAILPIT_UI_PORT}/api/v1`;
  const found = await fetch(`${box}/search?query=${encodeURIComponent(`to:${to}`)}`);
  const { messages } = (await found.json()) as { messages: { ID: string }[] };
  const id = messages[0]?.ID;
  if (!id) throw new Error('no mail yet');
  const mail = (await (await fetch(`${box}/message/${id}`)).json()) as { Text: string };
  const link = /https?:\/\/\S+token=[\w-]+/.exec(mail.Text)?.[0];
  if (!link) throw new Error('the mail has no link');
  return link;
};
