import type { SyncPage } from '@messenger/shared/schemas/changes';
import type { Bootstrap } from '@messenger/shared/schemas/api/messages';
import { describe, expect, it } from 'vitest';
import { createGroup, people, send } from '../attacker/chats';
import { poll } from '../attacker/poll';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack({
  copies: 1,
  workers: 1,
  env: { RETENTION_INTERVAL_MS: '300', ACCESS_TOKEN_TTL_SECONDS: '80000000' },
});

describe('removing old rows', () => {
  it('drops changes past the sync window and tells devices behind them to reload', async () => {
    const [a, b] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(a, [b]);
    const start = expectStatus<Bootstrap>(await b.api.get('/api/sync/bootstrap'), 200).cursor;
    await send(a, chatId, 'old');
    await b.api.get(`/api/sync?cursor=${start}`);
    await stack().clock.advance(40 * 86_400_000);
    const old = () => stack().db.changeEvent.count({ where: { chatId } });
    const before = await old();
    expect(before).toBeGreaterThan(0);
    await poll(async () => (await old()) === 0, 'the sweep');
    await send(a, chatId, 'new');
    // The oldest change missed is gone, so its age can no longer be read from it.
    const page = expectStatus<SyncPage>(await b.api.get(`/api/sync?cursor=${start}`), 200);
    expect(page.reset).toBe(true);
    const fresh = expectStatus<Bootstrap>(await b.api.get('/api/sync/bootstrap'), 200);
    await send(a, chatId, 'newer');
    const next = expectStatus<SyncPage>(await b.api.get(`/api/sync?cursor=${fresh.cursor}`), 200);
    expect(next.reset).toBe(false);
    expect(JSON.stringify(next.changes)).toContain('newer');
    await stack().clock.reset();
  });
});
