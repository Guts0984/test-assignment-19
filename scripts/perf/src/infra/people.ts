import { createApi, type Api } from '@messenger/load/infra/api';
import { inBatches } from '@messenger/load/infra/batches';
import type { Pool } from 'pg';

/** Signs in one device for each seeded user. */
export const signInAll = (
  base: string,
  password: string,
  emails: readonly string[],
): Promise<readonly Api[]> =>
  inBatches(emails, 8, async (email) => {
    const api = createApi(base);
    await api.login(email, password);
    return api;
  });

/** Emails of members of a chat, the lowest user numbers first. */
export const memberEmails = async (
  db: Pool,
  chatId: number,
  limit: number,
): Promise<readonly string[]> => {
  const found = await db.query<{ email: string }>(
    `SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.chat_id = $1 AND m.removed_at IS NULL AND u.banned_at IS NULL
       AND u.email LIKE '%@seed.test'
     ORDER BY u.id LIMIT $2`,
    [chatId, limit],
  );
  return found.rows.map((row) => row.email);
};

/** Times one request; any answer but 200 stops the measurement. */
export const timed = async (api: Api, path: string): Promise<{ ms: number; body: unknown }> => {
  const started = performance.now();
  const reply = await api.call('GET', path);
  const ms = performance.now() - started;
  if (reply.status !== 200) throw new Error(`${path.split('?')[0]} answered ${reply.status}`);
  return { ms, body: reply.body };
};
