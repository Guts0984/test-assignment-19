import { STATE_CHECKS } from '@messenger/db/state-checks';
import type { Pool } from 'pg';

/**
 * Recounts unread counters and the change feed for every user and chat. Returns how
 * many checks found something.
 */
export const verifyState = async (db: Pool, log: (line: string) => void): Promise<number> => {
  // Everything pending gets its feed position first, as a reading device would cause.
  await db.query('SELECT sequence_changes()');
  const first = await db.query<{ at: Date | null }>(
    'SELECT min(created_at) AS at FROM change_events',
  );
  // Without any event the feed has nothing it must cover.
  const baseline = first.rows[0]?.at ?? 'infinity';
  const sizes = await db.query<Record<string, string>>(
    `SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM chats) AS chats,
       (SELECT count(*) FROM memberships WHERE removed_at IS NULL) AS memberships,
       (SELECT count(*) FROM change_events) AS changes`,
  );
  log(`recounting ${JSON.stringify(sizes.rows[0])}`);
  let broken = 0;
  for (const { name, sql, sinceBaseline } of STATE_CHECKS) {
    const started = performance.now();
    const found = await db.query(sql, sinceBaseline ? [baseline] : []);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    if (found.rowCount) broken += 1;
    const result = found.rowCount ? `FAIL, ${found.rowCount} rows` : 'ok';
    log(`${name}: ${result} (${seconds} s)`);
  }
  return broken;
};
