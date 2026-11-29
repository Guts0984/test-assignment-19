import { userKey } from '@messenger/shared/presence/keys';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { directChat, people } from '../attacker/chats';
import { useSockets } from '../attacker/live';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';

const stack = useStack({ env: { PRESENCE_HEARTBEAT_MS: '200', PRESENCE_TTL_MS: '800' } });
const open = useSockets(stack);

describe('presence of a connected device', () => {
  it('does not expire while telling watchers is slow', async () => {
    const [a, b] = (await people(stack(), 2)) as [Device, Device];
    await directChat(a, b);
    const watcher = await open(a);
    await open(b);
    await watcher.emit('presence.watch', { userIds: [b.user.id] });
    // The watcher refresh reads blocks: holding that table stalls it, as load would.
    await stack().db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('LOCK TABLE blocks IN ACCESS EXCLUSIVE MODE');
        // Longer than the lifetime of an entry: nothing to poll for.
        await sleep(2_500);
        expect(await stack().redis.hlen(userKey(b.user.id))).toBeGreaterThan(0);
        expect(await stack().redis.hlen(userKey(a.user.id))).toBeGreaterThan(0);
      },
      { timeout: 20_000 },
    );
  });
});
