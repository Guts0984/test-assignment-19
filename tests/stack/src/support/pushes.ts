import type { Db } from '@messenger/db/client';
import { addOfflineMembers, type Offline } from '../../../../apps/api/test/attacker/bulk';
import type { Arrived } from '../../../../apps/api/test/attacker/push-stub';
import type { Stack } from '../../../../apps/api/test/attacker/stack';
import { env } from '../config/env';

const url = () => `http://127.0.0.1:${env.PUSH_STUB_PORT}/admin`;
const headers = () => ({ authorization: `Bearer ${env.PUSH_STUB_ADMIN_TOKEN}` });

/** What the compose stack's push service has shown for one chat, per token. */
export const shownFor = async (chatId: number): Promise<ReadonlyMap<string, Arrived[]>> => {
  const reply = await fetch(url(), { headers: headers() });
  const { pushes } = (await reply.json()) as { pushes: Arrived[] };
  const byToken = new Map<string, Arrived[]>();
  for (const push of pushes.filter((p) => p.chatId === chatId)) {
    byToken.set(push.token, [...(byToken.get(push.token) ?? []), push]);
  }
  return byToken;
};

export const stubCommand = async (body: object): Promise<void> => {
  const reply = await fetch(url(), {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
  });
  if (!reply.ok) throw new Error(`push stub answered ${reply.status}`);
};

/** Members with one offline device each, added to a chat of the running stack. */
export const offlineMembers = (db: Db, chatId: number, count: number): Promise<Offline[]> => {
  // The helper needs only these three of a test stack.
  const stack = {
    db,
    env: { PUSH_TOKEN_SECRET: env.PUSH_TOKEN_SECRET },
    clock: { now: () => new Date() },
  } as unknown as Stack;
  return addOfflineMembers(stack, chatId, count);
};
