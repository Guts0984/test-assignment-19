import type { Bootstrap } from '@messenger/shared/schemas/api/messages';
import type { SyncPage } from '@messenger/shared/schemas/changes';
import { describe, expect, it } from 'vitest';
import { createGroup, people, send } from '../attacker/chats';
import { expectError } from '../attacker/errors';
import { useStack } from '../attacker/use-stack';
import { expectStatus, signIn, type Device } from '../attacker/users';

const stack = useStack({
  env: { SYNC_MAX_CHANGES: '50', SYNC_PAGE_SIZE: '10', ACCESS_TOKEN_TTL_SECONDS: '8000000' },
});

const pull = (device: Device, cursor: number | string) =>
  device.api.get(`/api/sync?cursor=${cursor}`);
const start = async (device: Device) =>
  expectStatus<Bootstrap>(await device.api.get('/api/sync/bootstrap'), 200).cursor;
const page = async (device: Device, cursor: number) =>
  expectStatus<SyncPage>(await pull(device, cursor), 200);

describe('sync cursors', () => {
  it('rejects malformed, negative, future and never-issued positions', async () => {
    const [user, other] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(other, [user]);
    for (const bad of ['-1', 'abc', '1.5', '1e3', '', '01', '99999999999999999999', 'NaN']) {
      expectError(await pull(user, bad), 400, 'VALIDATION_FAILED');
    }
    expectError(await user.api.get('/api/sync'), 400, 'VALIDATION_FAILED');
    const mine = await start(user);
    for (let n = 0; n < 5; n += 1) await send(other, chatId, `${n}`);
    expectError(await pull(user, 999_999_999), 400, 'SYNC_CURSOR_INVALID');
    // A position handed to someone else is beyond what this device was given.
    const theirs = await start(other);
    expect(theirs).toBeGreaterThan(mine);
    expectError(await pull(user, theirs), 400, 'SYNC_CURSOR_INVALID');
    const fresh = await signIn(stack(), user.user);
    expectError(await pull(fresh, mine), 400, 'SYNC_CURSOR_INVALID');
    expect((await page(user, mine)).changes.length).toBeGreaterThan(0);
  });

  it('never contains another user`s chats, whatever the cursor', async () => {
    const [spy, a, b] = (await people(stack(), 3)) as [Device, Device, Device];
    const secret = await createGroup(a, [b], { title: 'secret plans' });
    await start(spy);
    await send(a, secret, 'the secret text');
    for (const cursor of [0, await start(spy)]) {
      const reply = await pull(spy, cursor);
      expect(reply.text).not.toContain('secret');
    }
    expect((await spy.api.get('/api/sync/bootstrap')).text).not.toContain('secret');
  });

  it.each([
    [50, false],
    [51, true],
  ])('with %d missed changes asks for a reload: %s', async (missed, reset) => {
    const [user, other] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(other, [user]);
    const cursor = await start(user);
    // Each message in a small chat is exactly one change for the other member.
    for (let n = 0; n < missed; n += 1) {
      if (n % 19 === 0) await stack().clock.advance(11_000);
      await send(other, chatId, `${n}`);
    }
    expect((await page(user, cursor)).reset).toBe(reset);
    expect((await user.api.get('/api/sync/bootstrap')).status).toBe(200);
  });

  it.each([
    [-1000, false],
    [0, false],
    [1000, true],
  ])('with the oldest missed change 30 days %d ms old: reload %s', async (extra, reset) => {
    await stack().clock.freeze(new Date('2026-06-01T00:00:00Z'));
    const [user, other] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(other, [user]);
    const cursor = await start(user);
    await send(other, chatId, 'old news');
    await stack().clock.advance(30 * 86_400_000 + extra);
    expect((await page(user, cursor)).reset).toBe(reset);
    await stack().clock.reset();
  });

  it('does not reload a quiet device that missed nothing', async () => {
    await stack().clock.freeze(new Date('2026-07-01T00:00:00Z'));
    const [user] = (await people(stack(), 1)) as [Device];
    const cursor = await start(user);
    await stack().clock.advance(60 * 86_400_000);
    expect(await page(user, cursor)).toMatchObject({ reset: false, hasMore: false });
    await stack().clock.reset();
  });
});
