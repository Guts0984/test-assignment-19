import { describe, expect, it } from 'vitest';
import { feedQuery } from '../../src/modules/sync/repo/feed';
import { fillActivity } from '../attacker/activity';
import { createGroup, people } from '../attacker/chats';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';

const stack = useStack({ copies: 1 });

describe('change feed query plan', () => {
  it('reads each chat through its own index, even with a generic plan', async () => {
    const [owner] = (await people(stack(), 1)) as [Device];
    let last = 0;
    for (let i = 0; i < 4; i += 1) {
      last = await createGroup(owner, []);
      await fillActivity(stack(), { chatId: last, authorId: owner.user.id, changes: 3000 });
    }
    await stack().db.$queryRaw`SELECT sequence_changes()`;
    await stack().db.$executeRawUnsafe('ANALYZE change_events, memberships');
    const query = feedQuery(BigInt(owner.user.id), 100, 1_000_000_000, 1001);
    // PostgreSQL may switch a prepared statement to its generic plan after a few runs.
    const plan = await stack().db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL plan_cache_mode = force_generic_plan');
      await tx.$executeRawUnsafe(`PREPARE feed_plan AS ${query.text}`);
      const rows = await tx.$queryRawUnsafe<Record<string, string>[]>(
        `EXPLAIN EXECUTE feed_plan(${query.values.map(Number).join(', ')})`,
      );
      await tx.$executeRawUnsafe('DEALLOCATE feed_plan');
      return rows;
    });
    const text = plan.map((row) => row['QUERY PLAN']).join('\n');
    expect(text).toContain('change_events_chat_pos');
    expect(text).not.toContain('change_events_pos_key');
  });
});
